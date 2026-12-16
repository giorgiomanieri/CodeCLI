import { createClaudeAccountsAdapter } from '@/modules/providers/list/claude/claude-accounts.adapter.js';
import { createCodexAccountsAdapter } from '@/modules/providers/list/codex/codex-accounts.adapter.js';
import type { LLMProvider, ProviderAccountsAdapter, SavedProviderAccount } from '@/shared/types.js';
import {
  AppError,
  IS_PLATFORM,
  readJsonConfig,
  readObjectRecord,
  readOptionalString,
  writePrivateJson,
} from '@/shared/utils.js';

type AccountStore = {
  accounts: SavedProviderAccount[];
  /** The account last seen in use, to notice when its login goes away. */
  activeId: string | null;
  /** The account in use when a sign-in began: it comes back if that ends without a login. */
  returnToId: string | null;
};

/** What leaves the server about an account: never a token. */
type ProviderAccountSummary = ReturnType<ProviderAccountsAdapter['describe']> & {
  id: string;
  isActive: boolean;
  /** Its saved login can no longer be renewed, so it takes a new sign-in. */
  isExpired: boolean;
};

type ProviderAccountList = {
  /** False where the login is not in a file this service can swap, or is not what the CLI uses. */
  supported: boolean;
  accounts: ProviderAccountSummary[];
};

type ProviderAccountsDependencies = {
  platformMode: boolean;
  now(): number;
};

/** A sign-in nobody finished or closed (the page went away) counts as given up after this long. */
const SIGN_IN_LIMIT_MS = 15 * 60 * 1000;

/**
 * Creates the service that keeps a copy of every login one CLI used on this
 * computer and puts one of them back in the CLI's own files. Exported so tests
 * can give it an adapter and a clock.
 */
export function createProviderAccountsService(
  adapter: ProviderAccountsAdapter,
  { platformMode = IS_PLATFORM, now = () => Date.now() }: Partial<ProviderAccountsDependencies> = {},
) {
  let queue: Promise<unknown> = Promise.resolve();
  // While a sign-in goes on there may be no login, which says nothing about the saved one.
  let signInEndsAt = 0;
  let signInTimer: NodeJS.Timeout | undefined;

  /** One operation at a time: each reads the files and then writes them. */
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = queue.then(run, run);
    queue = result.catch(() => undefined);
    return result;
  };

  const refuse = (code: string, statusCode: number, message: string, params: Record<string, string> = {}) =>
    new AppError(message, { code, statusCode, params: { provider: adapter.label, ...params } });

  const isSupported = async (): Promise<boolean> => !platformMode && adapter.isSupported();

  const assertSupported = async () => {
    if (!(await isSupported())) {
      throw refuse('PROVIDER_ACCOUNTS_UNSUPPORTED', 400, `${adapter.label} accounts cannot be switched on this server.`);
    }
  };

  /**
   * A process that started with the old account may renew its login and save
   * it over the new one, so nothing may be at work during a change.
   */
  const assertIdle = async () => {
    const sessions = await adapter.listBusySessions();
    if (sessions.length > 0) {
      const names = sessions.slice(0, 3).join(', ') + (sessions.length > 3 ? ` (+${sessions.length - 3})` : '');
      throw refuse(
        'PROVIDER_ACCOUNT_BUSY',
        409,
        `${adapter.label} is working in: ${names}. Change account when it is done, or stop it.`,
        { sessions: names },
      );
    }
  };

  const readStore = async (): Promise<AccountStore> => {
    const { accounts: entries, activeId, returnToId } = await readJsonConfig(adapter.storePath());
    const accounts = (Array.isArray(entries) ? entries : []).flatMap((entry): SavedProviderAccount[] => {
      const record = readObjectRecord(entry);
      const id = readOptionalString(record?.id);
      const login = readObjectRecord(record?.login);
      const profile = readObjectRecord(record?.profile);
      return id && login && profile
        ? [{ id, login, profile, ...(record?.isRejected === true ? { isRejected: true as const } : {}) }]
        : [];
    });
    return {
      accounts,
      activeId: readOptionalString(activeId) ?? null,
      returnToId: readOptionalString(returnToId) ?? null,
    };
  };

  const writeStore = async (store: AccountStore): Promise<AccountStore> => {
    await writePrivateJson(adapter.storePath(), { version: 1, ...store });
    return store;
  };

  /** What to make of an empty login file. */
  const settleSignedOut = async (store: AccountStore): Promise<AccountStore> => {
    const returnTo = store.accounts.find((account) => account.id === store.returnToId);
    if (returnTo) {
      await adapter.withLock(() => adapter.writeCurrent(returnTo));
      return writeStore({ accounts: store.accounts, activeId: returnTo.id, returnToId: null });
    }
    if (!store.activeId) {
      return store;
    }
    // A CLI deletes a login its provider turned down, and revokes one it signs
    // out of. Either way the copy is no good any more.
    return writeStore({
      accounts: store.accounts.map((account) => (account.id === store.activeId ? { ...account, isRejected: true } : account)),
      activeId: null,
      returnToId: null,
    });
  };

  /**
   * Saves the login in use, over an older copy of it: the CLI renews it now and
   * then, and the copy from before a renewal no longer works.
   */
  const saveCurrent = async (): Promise<AccountStore & { isUnnamed: boolean }> => {
    const store = await readStore();
    const { current, isSignedOut } = await adapter.readCurrent();
    const isSigningIn = now() < signInEndsAt;
    if (!current) {
      const settled = isSignedOut && !isSigningIn ? await settleSignedOut(store) : { ...store, activeId: null };
      return { ...settled, isUnnamed: !isSignedOut };
    }

    // The sign-in has not replaced the login yet.
    const isWaiting = isSigningIn && store.returnToId === current.id;
    if (!isWaiting) {
      signInEndsAt = 0;
    }
    const isKnown = store.accounts.some((account) => account.id === current.id);
    const updated: AccountStore = {
      accounts: isKnown
        ? store.accounts.map((account) => (account.id === current.id ? current : account))
        : [...store.accounts, current],
      activeId: current.id,
      returnToId: isWaiting ? store.returnToId : null,
    };
    if (JSON.stringify(updated) !== JSON.stringify(store)) {
      await writeStore(updated);
    }
    return { ...updated, isUnnamed: false };
  };

  /** Before the login in use is replaced: it must be in the store, or it would be lost. */
  const saveBeforeChange = async (): Promise<AccountStore> => {
    const { isUnnamed, ...store } = await saveCurrent();
    if (isUnnamed) {
      throw refuse(
        'PROVIDER_ACCOUNT_UNSAVED',
        409,
        `The ${adapter.label} login in use could not be saved, so it was left as it is. Try again in a moment.`,
      );
    }
    return store;
  };

  const isExpired = (account: SavedProviderAccount): boolean => {
    const limit = adapter.expiresAt(account);
    return account.isRejected === true || (limit !== null && limit <= now());
  };

  const summarize = ({ accounts, activeId }: Pick<AccountStore, 'accounts' | 'activeId'>): ProviderAccountList => ({
    supported: true,
    accounts: accounts.map((account) => ({
      id: account.id,
      ...adapter.describe(account),
      isActive: account.id === activeId,
      isExpired: isExpired(account),
    })),
  });

  const findAccount = (accounts: SavedProviderAccount[], id: string): SavedProviderAccount => {
    const account = accounts.find((candidate) => candidate.id === id);
    if (!account) {
      throw refuse('PROVIDER_ACCOUNT_NOT_FOUND', 404, `This ${adapter.label} account is no longer saved.`);
    }
    return account;
  };

  return {
    /** The saved accounts, the one in use among them: reading the list also saves a login made elsewhere. */
    list(): Promise<ProviderAccountList> {
      return inTurn(async () => (
        await isSupported() ? summarize(await saveCurrent()) : { supported: false, accounts: [] }
      ));
    },

    /** Called before a sign-in, which replaces the login in use: that one is saved first. */
    prepareLogin(): Promise<ProviderAccountList> {
      return inTurn(async () => {
        await assertSupported();
        await assertIdle();
        const store = await saveBeforeChange();
        // A second try finds no login in use, and still goes back to the same one.
        await writeStore({ ...store, returnToId: store.activeId ?? store.returnToId });
        signInEndsAt = now() + SIGN_IN_LIMIT_MS;
        // The page that asked may never come back to say how it ended.
        clearTimeout(signInTimer);
        signInTimer = setTimeout(() => {
          void inTurn(saveCurrent).catch((error: Error) => {
            console.error(`Could not settle the ${adapter.label} sign-in:`, error.message);
          });
        }, SIGN_IN_LIMIT_MS + 1000);
        signInTimer.unref();
        if (store.activeId) {
          await adapter.clearCurrent?.();
        }
        return summarize(store);
      });
    },

    /** Called when the sign-in is over or given up: without a new login the previous one comes back. */
    finishLogin(): Promise<ProviderAccountList> {
      return inTurn(async () => {
        await assertSupported();
        signInEndsAt = 0;
        return summarize(await saveCurrent());
      });
    },

    /** Makes a saved account the one the CLI uses, here and in every terminal. */
    switchTo(id: string): Promise<ProviderAccountList> {
      return inTurn(async () => {
        await assertSupported();
        await assertIdle();
        const store = await saveBeforeChange();
        const target = findAccount(store.accounts, id);
        if (target.id === store.activeId) {
          return summarize(store);
        }
        if (isExpired(target)) {
          throw refuse('PROVIDER_ACCOUNT_EXPIRED', 409, 'The saved login of this account has expired. Sign in to it again.');
        }
        await adapter.withLock(async () => {
          // Once more under the lock: the CLI may have just renewed it.
          const { accounts } = await saveBeforeChange();
          await adapter.writeCurrent(target);
          await writeStore({ accounts, activeId: target.id, returnToId: null });
        });
        signInEndsAt = 0;
        return summarize({ accounts: store.accounts, activeId: target.id });
      });
    },

    /** Forgets a saved login. The one in use stays: it would be saved again at once. */
    remove(id: string): Promise<ProviderAccountList> {
      return inTurn(async () => {
        await assertSupported();
        const { accounts, activeId, returnToId } = await saveCurrent();
        findAccount(accounts, id);
        if (id === activeId || id === returnToId) {
          throw refuse('PROVIDER_ACCOUNT_IN_USE', 409, 'This account is in use. Switch to another one before you remove it.');
        }
        return summarize(await writeStore({
          accounts: accounts.filter((account) => account.id !== id),
          activeId,
          returnToId,
        }));
      });
    },
  };
}

// Made at the first request, not while modules load: the adapters reach back to the module's index, which exports this file.
const adapterFactories: Partial<Record<LLMProvider, () => ProviderAccountsAdapter>> = {
  claude: () => createClaudeAccountsAdapter(),
  codex: () => createCodexAccountsAdapter(),
};
// One service for each agent: its queue keeps two changes apart.
const services = new Map<LLMProvider, ReturnType<typeof createProviderAccountsService>>();

/** Used by the provider routes for the accounts in the settings and in the sidebar, and by the plugins module to know the account in use. Only Claude and Codex have them. */
export function getProviderAccountsService(provider: LLMProvider): ReturnType<typeof createProviderAccountsService> {
  const createAdapter = adapterFactories[provider];
  if (!createAdapter) {
    throw new AppError(`${provider} accounts cannot be switched on this server.`, {
      code: 'PROVIDER_ACCOUNTS_UNSUPPORTED',
      statusCode: 400,
      params: { provider },
    });
  }
  const service = services.get(provider) ?? createProviderAccountsService(createAdapter());
  services.set(provider, service);
  return service;
}
