import { chmod, mkdir, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { sessionsDb } from '@/modules/database/index.js';
import { ClaudeProviderAuth } from '@/modules/providers/list/claude/claude-auth.provider.js';
import { listBusyClaudeCliSessions } from '@/modules/providers/services/claude-cli-liveness.service.js';
import { sessionsService } from '@/modules/providers/services/sessions.service.js';
import {
  AppError,
  IS_PLATFORM,
  readJsonConfig,
  readObjectRecord,
  readOptionalString,
  resolveClaudeConfigDir,
  resolveClaudeGlobalConfigPath,
} from '@/shared/utils.js';

type JsonRecord = Record<string, unknown>;

/** One saved login. `login` and `profile` are Claude Code's own `claudeAiOauth` and `oauthAccount`, kept whole. */
type SavedClaudeAccount = {
  id: string;
  login: JsonRecord;
  profile: JsonRecord;
  /** Claude Code dropped this login while it was in use: the server no longer accepts it. */
  isRejected?: true;
};

type AccountStore = {
  accounts: SavedClaudeAccount[];
  /** The account last seen in use, to notice when its login goes away. */
  activeId: string | null;
};

/** What leaves the server about an account: never a token. */
type ClaudeAccountSummary = {
  id: string;
  email: string;
  organization: string | null;
  plan: string | null;
  isActive: boolean;
  /** Its saved login can no longer be renewed, so it takes a new sign-in. */
  isExpired: boolean;
};

type ClaudeAccountList = {
  /** False where the login is not in a file this service can swap, or is not what Claude Code uses. */
  supported: boolean;
  accounts: ClaudeAccountSummary[];
};

type ClaudeAccountsDependencies = {
  platform: NodeJS.Platform;
  platformMode: boolean;
  /** Whether an API key, a fixed token or Bedrock takes the place of the stored login. */
  isLoginBypassed(): Promise<boolean>;
  /** Names of the Claude sessions at work, in CodeCLI or in any terminal. */
  listBusySessions(): Promise<string[]>;
  now(): number;
  lockWaitMs: number;
};

const STORE_FILE_NAME = 'codecli-accounts.json';
const CREDENTIALS_FILE_NAME = '.credentials.json';

/** Claude Code drops a lock not refreshed for this long, so this service does too. */
const STALE_LOCK_MS = 15_000;

/**
 * What Claude Code remembers in its configuration about the account in use.
 * It asks for them again when they are missing; kept, they would describe the
 * account just left (its models, its extra usage).
 */
const ACCOUNT_CACHE_KEYS = [
  'modelAccessCache',
  'orgModelDefaultCache',
  'additionalModelOptionsCache',
  'additionalModelCostsCache',
  'hasAvailableSubscription',
  'cachedExtraUsageDisabledReason',
];

const credentialsPath = () => path.join(resolveClaudeConfigDir(), CREDENTIALS_FILE_NAME);
const storePath = () => path.join(resolveClaudeConfigDir(), STORE_FILE_NAME);

const wait = (ms: number) => new Promise<void>((resolve) => {
  setTimeout(resolve, ms);
});

const listBusySessions = async (): Promise<string[]> => {
  const names = (await sessionsService.listRunningSessions())
    .filter((session) => session.provider === 'claude')
    .map((session) => sessionsDb.getSessionById(session.sessionId)?.custom_name || session.sessionId);
  // The list above leaves out a terminal session CodeCLI has not indexed.
  const unknown = (await listBusyClaudeCliSessions())
    .filter((live) => !sessionsDb.getSessionByProviderSessionId(live.providerSessionId))
    .map((live) => live.providerSessionId);
  return [...new Set([...names, ...unknown])];
};

const defaultDependencies: ClaudeAccountsDependencies = {
  platform: process.platform,
  platformMode: IS_PLATFORM,
  isLoginBypassed: () => new ClaudeProviderAuth().isStoredLoginBypassed(),
  listBusySessions,
  now: () => Date.now(),
  lockWaitMs: 5000,
};

/** Windows refuses to replace a file another program is reading; that lasts an instant. */
async function replaceFile(temporaryPath: string, target: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporaryPath, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 9 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) {
        await unlink(temporaryPath).catch(() => undefined);
        throw error;
      }
      await wait(50);
    }
  }
}

/** Replaces the file in one step, so that a crash or a reader never meets half of it. Only the user can read it. */
async function writePrivateJson(target: string, content: JsonRecord): Promise<void> {
  const temporaryPath = `${target}.codecli-${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(content, null, 2)}\n`, { mode: 0o600 });
  // `mode` only applies to a new file, and one may be left from a crash.
  await chmod(temporaryPath, 0o600);
  await replaceFile(temporaryPath, target);
}

/**
 * Holds one of Claude Code's lock folders while `run` works. It creates the
 * folder to take the lock, and so does this.
 */
async function withClaudeLock<T>(lockPath: string, waitMs: number, run: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      await mkdir(lockPath);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
      const lock = await stat(lockPath).catch(() => null);
      if (lock && Date.now() - lock.mtimeMs > STALE_LOCK_MS) {
        await rmdir(lockPath).catch(() => undefined);
      }
      if (Date.now() > deadline) {
        throw new AppError('Claude Code is saving its login right now. Try again in a moment.', {
          code: 'CLAUDE_ACCOUNT_LOCKED',
          statusCode: 409,
        });
      }
      await wait(100);
    }
  }
  try {
    return await run();
  } finally {
    await rmdir(lockPath).catch(() => undefined);
  }
}

/** The same email can belong to several organizations, each with its own login. */
const accountId = (login: JsonRecord, profile: JsonRecord): string | null => {
  const account = readOptionalString(profile.accountUuid) ?? readOptionalString(profile.emailAddress);
  const organization = readOptionalString(profile.organizationUuid) ?? readOptionalString(login.organizationUuid);
  return account ? [account, organization].filter(Boolean).join('_') : null;
};

/** The login and the profile are in two files, and a sign-in writes them one after the other. */
const describeSameAccount = (login: JsonRecord, profile: JsonRecord): boolean =>
  ['accountUuid', 'organizationUuid'].every((key) => {
    const ofLogin = readOptionalString(login[key]);
    const ofProfile = readOptionalString(profile[key]);
    return !ofLogin || !ofProfile || ofLogin === ofProfile;
  });

const readPlan = ({ login, profile }: SavedClaudeAccount): string | null => {
  const name = readOptionalString(profile.planDisplayName);
  if (name) {
    return name;
  }
  const type = readOptionalString(login.subscriptionType);
  return type ? type.charAt(0).toUpperCase() + type.slice(1) : null;
};

/**
 * Creates the service that keeps a copy of every Claude login used on this
 * computer and puts one of them back in Claude Code's own files. Exported so
 * tests can replace the platform, the busy sessions and the clock.
 */
export function createClaudeAccountsService(overrides: Partial<ClaudeAccountsDependencies> = {}) {
  const dependencies = { ...defaultDependencies, ...overrides };
  let queue: Promise<unknown> = Promise.resolve();
  // A sign-in left halfway may leave no login, which says nothing about the saved one.
  let isSigningIn = false;

  /** One operation at a time: each reads the files and then writes them. */
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = queue.then(run, run);
    queue = result.catch(() => undefined);
    return result;
  };

  const isSupported = async (): Promise<boolean> =>
    // macOS keeps the login in the Keychain.
    dependencies.platform !== 'darwin' && !dependencies.platformMode && !(await dependencies.isLoginBypassed());

  const assertSupported = async () => {
    if (!(await isSupported())) {
      throw new AppError('Claude accounts cannot be switched on this server.', {
        code: 'CLAUDE_ACCOUNTS_UNSUPPORTED',
        statusCode: 400,
      });
    }
  };

  /**
   * A process that started with the old account may renew its login and save
   * it over the new one, so nothing may be at work during a change.
   */
  const assertIdle = async () => {
    const sessions = await dependencies.listBusySessions();
    if (sessions.length > 0) {
      const names = sessions.slice(0, 3).join(', ') + (sessions.length > 3 ? ` (+${sessions.length - 3})` : '');
      throw new AppError(`Claude is working in: ${names}. Change account when it is done, or stop it.`, {
        code: 'CLAUDE_ACCOUNT_BUSY',
        statusCode: 409,
        params: { sessions: names },
      });
    }
  };

  const readStore = async (): Promise<AccountStore> => {
    const { accounts: entries, activeId } = await readJsonConfig(storePath());
    const accounts = (Array.isArray(entries) ? entries : []).flatMap((entry): SavedClaudeAccount[] => {
      const record = readObjectRecord(entry);
      const id = readOptionalString(record?.id);
      const login = readObjectRecord(record?.login);
      const profile = readObjectRecord(record?.profile);
      return id && login && profile
        ? [{ id, login, profile, ...(record?.isRejected === true ? { isRejected: true as const } : {}) }]
        : [];
    });
    return { accounts, activeId: readOptionalString(activeId) ?? null };
  };

  const writeStore = ({ accounts, activeId }: AccountStore) =>
    writePrivateJson(storePath(), { version: 1, activeId, accounts });

  /** `isSignedOut` is a missing login, as opposed to one this service cannot name yet. */
  const readCurrent = async (): Promise<{ current: SavedClaudeAccount | null; isSignedOut: boolean }> => {
    const login = readObjectRecord((await readJsonConfig(credentialsPath())).claudeAiOauth);
    if (!login || !readOptionalString(login.accessToken)) {
      return { current: null, isSignedOut: true };
    }
    const profile = readObjectRecord((await readJsonConfig(resolveClaudeGlobalConfigPath())).oauthAccount);
    const id = profile && describeSameAccount(login, profile) ? accountId(login, profile) : null;
    return { current: profile && id ? { id, login, profile } : null, isSignedOut: false };
  };

  /**
   * Saves the login in use, over an older copy of it: Claude Code renews it
   * every few hours, and the copy from before a renewal no longer works.
   * Claude Code deletes a login the server turned down, so when the one in use
   * is gone its copy is no good either.
   */
  const saveCurrent = async (): Promise<AccountStore> => {
    const { accounts, activeId } = await readStore();
    const { current, isSignedOut } = await readCurrent();
    if (!current) {
      if (!isSignedOut || isSigningIn || !activeId) {
        return { accounts, activeId: null };
      }
      const marked: AccountStore = {
        accounts: accounts.map((account) => (account.id === activeId ? { ...account, isRejected: true } : account)),
        activeId: null,
      };
      await writeStore(marked);
      return marked;
    }
    isSigningIn = false;
    const index = accounts.findIndex((account) => account.id === current.id);
    if (activeId === current.id && index >= 0 && JSON.stringify(accounts[index]) === JSON.stringify(current)) {
      return { accounts, activeId };
    }
    const updated = index >= 0
      ? accounts.map((account) => (account.id === current.id ? current : account))
      : [...accounts, current];
    const store: AccountStore = { accounts: updated, activeId: current.id };
    await writeStore(store);
    return store;
  };

  const isExpired = ({ login, isRejected }: SavedClaudeAccount): boolean => {
    if (isRejected) {
      return true;
    }
    const limit = readOptionalString(login.refreshToken) ? login.refreshTokenExpiresAt : login.expiresAt;
    return typeof limit === 'number' && limit <= dependencies.now();
  };

  const summarize = ({ accounts, activeId }: AccountStore): ClaudeAccountList => ({
    supported: true,
    accounts: accounts.map((account) => ({
      id: account.id,
      email: readOptionalString(account.profile.emailAddress) ?? account.id,
      organization: readOptionalString(account.profile.organizationName) ?? null,
      plan: readPlan(account),
      isActive: account.id === activeId,
      isExpired: isExpired(account),
    })),
  });

  const withLoginFiles = <T>(run: () => Promise<T>): Promise<T> =>
    withClaudeLock(path.join(resolveClaudeConfigDir(), '.storage-write.lock'), dependencies.lockWaitMs, () =>
      withClaudeLock(`${resolveClaudeGlobalConfigPath()}.lock`, dependencies.lockWaitMs, run));

  const findAccount = (accounts: SavedClaudeAccount[], id: string): SavedClaudeAccount => {
    const account = accounts.find((candidate) => candidate.id === id);
    if (!account) {
      throw new AppError('This Claude account is no longer saved.', { code: 'CLAUDE_ACCOUNT_NOT_FOUND', statusCode: 404 });
    }
    return account;
  };

  return {
    /** The saved accounts, the one in use among them: reading the list also saves a login made elsewhere. */
    list(): Promise<ClaudeAccountList> {
      return inTurn(async () => {
        if (!(await isSupported())) {
          return { supported: false, accounts: [] };
        }
        return summarize(await saveCurrent());
      });
    },

    /** Called before a sign-in, which replaces the login in use: that one is saved first. */
    prepareLogin(): Promise<ClaudeAccountList> {
      return inTurn(async () => {
        await assertSupported();
        await assertIdle();
        const store = await saveCurrent();
        isSigningIn = true;
        return summarize(store);
      });
    },

    /** Makes a saved account the one Claude Code uses, here and in every terminal. */
    switchTo(id: string): Promise<ClaudeAccountList> {
      return inTurn(async () => {
        await assertSupported();
        await assertIdle();
        return withLoginFiles(async () => {
          const store = await saveCurrent();
          const target = findAccount(store.accounts, id);
          if (target.id === store.activeId) {
            return summarize(store);
          }
          if (isExpired(target)) {
            throw new AppError('The saved login of this account has expired. Sign in to it again.', {
              code: 'CLAUDE_ACCOUNT_EXPIRED',
              statusCode: 409,
            });
          }

          // Both files hold more than the login (MCP logins, projects), which stays.
          const credentials = await readJsonConfig(credentialsPath());
          const configuration = await readJsonConfig(resolveClaudeGlobalConfigPath());
          const nextConfiguration: JsonRecord = { ...configuration, oauthAccount: target.profile };
          for (const key of ACCOUNT_CACHE_KEYS) {
            delete nextConfiguration[key];
          }

          await writePrivateJson(credentialsPath(), { ...credentials, claudeAiOauth: target.login });
          try {
            await writePrivateJson(resolveClaudeGlobalConfigPath(), nextConfiguration);
          } catch (error) {
            // One account's login with another's profile is worse than no change.
            await writePrivateJson(credentialsPath(), credentials);
            throw error;
          }
          isSigningIn = false;
          const switched: AccountStore = { accounts: store.accounts, activeId: target.id };
          await writeStore(switched);
          return summarize(switched);
        });
      });
    },

    /** Forgets a saved login. The one in use stays: it would be saved again at once. */
    remove(id: string): Promise<ClaudeAccountList> {
      return inTurn(async () => {
        await assertSupported();
        const { accounts, activeId } = await saveCurrent();
        findAccount(accounts, id);
        if (id === activeId) {
          throw new AppError('This account is in use. Switch to another one before you remove it.', {
            code: 'CLAUDE_ACCOUNT_IN_USE',
            statusCode: 409,
          });
        }
        const remaining: AccountStore = { accounts: accounts.filter((account) => account.id !== id), activeId };
        await writeStore(remaining);
        return summarize(remaining);
      });
    },
  };
}

/** Used by the provider routes for the accounts in the settings and in the sidebar. */
export const claudeAccountsService = createClaudeAccountsService();
