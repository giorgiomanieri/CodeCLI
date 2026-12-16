import { mkdir, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { sessionsDb } from '@/modules/database/index.js';
import { ClaudeProviderAuth } from '@/modules/providers/list/claude/claude-auth.provider.js';
import { listBusyClaudeCliSessions } from '@/modules/providers/services/claude-cli-liveness.service.js';
import { sessionsService } from '@/modules/providers/services/sessions.service.js';
import type { ProviderAccountsAdapter } from '@/shared/types.js';
import {
  AppError,
  readJsonConfig,
  readObjectRecord,
  readOptionalString,
  resolveClaudeConfigDir,
  resolveClaudeGlobalConfigPath,
  writePrivateJson,
} from '@/shared/utils.js';

type JsonRecord = Record<string, unknown>;

/** Claude Code drops a lock not refreshed for this long, so this adapter does too. */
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

const credentialsPath = () => path.join(resolveClaudeConfigDir(), '.credentials.json');

const wait = (ms: number) => new Promise<void>((resolve) => {
  setTimeout(resolve, ms);
});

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
          code: 'PROVIDER_ACCOUNT_LOCKED',
          statusCode: 409,
          params: { provider: 'Claude Code' },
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

/**
 * Claude Code's login for the provider accounts service: `claudeAiOauth` in
 * `.credentials.json`, and who it belongs to in `oauthAccount` of the global
 * configuration. A factory for the tests, which replace what depends on the computer.
 */
export function createClaudeAccountsAdapter(
  options: Partial<{ platform: NodeJS.Platform; lockWaitMs: number }> & Partial<Pick<ProviderAccountsAdapter, 'listBusySessions'>> = {},
): ProviderAccountsAdapter {
  const { platform = process.platform, lockWaitMs = 5000 } = options;
  return {
    label: 'Claude',
    storePath: () => path.join(resolveClaudeConfigDir(), 'codecli-accounts.json'),
    // macOS keeps the login in the Keychain.
    isSupported: async () => platform !== 'darwin' && !(await new ClaudeProviderAuth().isStoredLoginBypassed()),
    listBusySessions: options.listBusySessions ?? listBusySessions,

    async readCurrent() {
      const login = readObjectRecord((await readJsonConfig(credentialsPath())).claudeAiOauth);
      if (!login || !readOptionalString(login.accessToken)) {
        return { current: null, isSignedOut: true };
      }
      const profile = readObjectRecord((await readJsonConfig(resolveClaudeGlobalConfigPath())).oauthAccount);
      const id = profile && describeSameAccount(login, profile) ? accountId(login, profile) : null;
      return { current: profile && id ? { id, login, profile } : null, isSignedOut: false };
    },

    async writeCurrent({ login, profile }) {
      // Both files hold more than the login (MCP logins, projects), which stays.
      const credentials = await readJsonConfig(credentialsPath());
      const configuration: JsonRecord = { ...await readJsonConfig(resolveClaudeGlobalConfigPath()), oauthAccount: profile };
      for (const key of ACCOUNT_CACHE_KEYS) {
        delete configuration[key];
      }

      await writePrivateJson(credentialsPath(), { ...credentials, claudeAiOauth: login });
      try {
        await writePrivateJson(resolveClaudeGlobalConfigPath(), configuration);
      } catch (error) {
        // One account's login with another's profile is worse than no change.
        await writePrivateJson(credentialsPath(), credentials);
        throw error;
      }
    },

    withLock: (run) =>
      withClaudeLock(path.join(resolveClaudeConfigDir(), '.storage-write.lock'), lockWaitMs, () =>
        withClaudeLock(`${resolveClaudeGlobalConfigPath()}.lock`, lockWaitMs, run)),

    describe({ id, login, profile }) {
      const type = readOptionalString(login.subscriptionType);
      return {
        email: readOptionalString(profile.emailAddress) ?? id,
        organization: readOptionalString(profile.organizationName) ?? null,
        plan: readOptionalString(profile.planDisplayName) ?? (type ? type.charAt(0).toUpperCase() + type.slice(1) : null),
      };
    },

    expiresAt({ login }) {
      const limit = readOptionalString(login.refreshToken) ? login.refreshTokenExpiresAt : login.expiresAt;
      return typeof limit === 'number' ? limit : null;
    },
  };
}
