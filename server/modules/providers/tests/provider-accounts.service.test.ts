import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createClaudeAccountsAdapter } from '@/modules/providers/list/claude/claude-accounts.adapter.js';
import { createCodexAccountsAdapter } from '@/modules/providers/list/codex/codex-accounts.adapter.js';
import { createProviderAccountsService } from '@/modules/providers/services/provider-accounts.service.js';
import { AppError } from '@/shared/utils.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

/** Whatever of these the developer's shell sets would take the place of the login. */
const CLAUDE_ENV_KEYS = [
  'CLAUDE_CONFIG_DIR',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
];

const login = (account: string, organization: string, token: string, refreshTokenExpiresAt = NOW + 100 * HOUR) => ({
  accessToken: `access-${token}`,
  refreshToken: `refresh-${token}`,
  expiresAt: NOW + HOUR,
  refreshTokenExpiresAt,
  subscriptionType: 'max',
  accountUuid: account,
  organizationUuid: organization,
});

const profile = (account: string, organization: string, email: string) => ({
  accountUuid: account,
  organizationUuid: organization,
  emailAddress: email,
  organizationName: `Org ${organization}`,
});

type Folder = {
  directory: string;
  signIn: (account: string, organization: string, token?: string, refreshTokenExpiresAt?: number) => Promise<void>;
  read: (name: string) => Promise<Record<string, any>>;
};

/** A Claude folder of its own: no test may touch the login of whoever runs it. */
async function withClaudeFolder(run: (folder: Folder) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'claude-accounts-'));
  const previous = Object.fromEntries(CLAUDE_ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of CLAUDE_ENV_KEYS) delete process.env[key];
  process.env.CLAUDE_CONFIG_DIR = directory;
  const read = async (name: string) => JSON.parse(await readFile(path.join(directory, name), 'utf8')) as Record<string, any>;
  const write = (name: string, content: unknown) => writeFile(path.join(directory, name), JSON.stringify(content));
  try {
    await write('.credentials.json', { mcpOAuth: { server: 'kept' } });
    await write('.claude.json', { projects: { '/work': { kept: true } }, modelAccessCache: ['old'] });
    await run({
      directory,
      read,
      signIn: async (account, organization, token = account, refreshTokenExpiresAt) => {
        await write('.credentials.json', {
          ...await read('.credentials.json'),
          claudeAiOauth: login(account, organization, token, refreshTokenExpiresAt),
        });
        await write('.claude.json', {
          ...await read('.claude.json'),
          oauthAccount: profile(account, organization, `${account}@example.com`),
        });
      },
    });
  } finally {
    for (const key of CLAUDE_ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    await rm(directory, { recursive: true, force: true });
  }
}

type ServiceOptions = { platform?: NodeJS.Platform; platformMode?: boolean; listBusySessions?: () => Promise<string[]>; now?: () => number };

const createService = ({ platform = 'linux', platformMode = false, listBusySessions = async () => [], now = () => NOW }: ServiceOptions = {}) =>
  createProviderAccountsService(createClaudeAccountsAdapter({ platform, listBusySessions, lockWaitMs: 200 }), { platformMode, now });

const rejectsWithCode = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (error: unknown) => error instanceof AppError && error.code === code);

const activeOf = (list: { accounts: { id: string; isActive: boolean }[] }) =>
  list.accounts.filter((account) => account.isActive).map((account) => account.id);

test('lists the login in use and each one made after it, without their tokens', async () => {
  await withClaudeFolder(async ({ signIn }) => {
    const service = createService();
    assert.deepEqual(await service.list(), { supported: true, accounts: [] });

    await signIn('ada', 'home');
    await service.list();
    await signIn('ada', 'work');
    await service.list();
    await signIn('bob', 'work');
    const list = await service.list();

    assert.deepEqual(list.accounts.map(({ id, email, organization, plan }) => [id, email, organization, plan]), [
      ['ada_home', 'ada@example.com', 'Org home', 'Max'],
      ['ada_work', 'ada@example.com', 'Org work', 'Max'],
      ['bob_work', 'bob@example.com', 'Org work', 'Max'],
    ]);
    assert.deepEqual(activeOf(list), ['bob_work']);
    assert.doesNotMatch(JSON.stringify(list), /access-|refresh-/);
  });
});

test('switching puts the login and the profile back, and keeps the rest of both files', async () => {
  await withClaudeFolder(async ({ directory, signIn, read }) => {
    const service = createService();
    await signIn('ada', 'home');
    await service.prepareLogin();
    await signIn('bob', 'work');

    const list = await service.switchTo('ada_home');

    assert.deepEqual(activeOf(list), ['ada_home']);
    const credentials = await read('.credentials.json');
    assert.equal(credentials.claudeAiOauth.refreshToken, 'refresh-ada');
    assert.deepEqual(credentials.mcpOAuth, { server: 'kept' });
    const configuration = await read('.claude.json');
    assert.equal(configuration.oauthAccount.emailAddress, 'ada@example.com');
    assert.deepEqual(configuration.projects, { '/work': { kept: true } });
    assert.equal('modelAccessCache' in configuration, false);
    assert.deepEqual(activeOf(await service.list()), ['ada_home']);
    assert.deepEqual((await readdir(directory)).sort(), ['.claude.json', '.credentials.json', 'codecli-accounts.json']);
    if (process.platform !== 'win32') {
      assert.equal((await stat(path.join(directory, 'codecli-accounts.json'))).mode & 0o777, 0o600);
    }
  });
});

test('a login renewed while in use is the one that comes back', async () => {
  await withClaudeFolder(async ({ signIn, read }) => {
    const service = createService();
    await signIn('ada', 'home', 'first');
    await service.list();
    await signIn('bob', 'work');
    await service.list();
    await service.switchTo('ada_home');
    await signIn('ada', 'home', 'renewed');

    await service.switchTo('bob_work');
    await service.switchTo('ada_home');

    assert.equal((await read('.credentials.json')).claudeAiOauth.refreshToken, 'refresh-renewed');
  });
});

test('nothing changes while Claude works, and the message names the sessions', async () => {
  await withClaudeFolder(async ({ signIn, read }) => {
    let busy: string[] = [];
    const service = createService({ listBusySessions: async () => busy });
    await signIn('ada', 'home');
    await service.list();
    await signIn('bob', 'work');

    busy = ['One', 'Two', 'Three', 'Four'];
    await assert.rejects(service.switchTo('ada_home'), (error: unknown) =>
      error instanceof AppError && error.code === 'PROVIDER_ACCOUNT_BUSY' && error.params?.sessions === 'One, Two, Three (+1)');
    await rejectsWithCode(service.prepareLogin(), 'PROVIDER_ACCOUNT_BUSY');
    assert.equal((await read('.credentials.json')).claudeAiOauth.refreshToken, 'refresh-bob');
  });
});

test('an expired login is marked and cannot be chosen', async () => {
  await withClaudeFolder(async ({ signIn }) => {
    const service = createService();
    await signIn('ada', 'home', 'ada', NOW - 1);
    await service.list();
    await signIn('bob', 'work');

    assert.deepEqual((await service.list()).accounts.map((account) => account.isExpired), [true, false]);
    await rejectsWithCode(service.switchTo('ada_home'), 'PROVIDER_ACCOUNT_EXPIRED');
  });
});

test('a login Claude Code dropped while in use takes a new sign-in, and is good again after it', async () => {
  await withClaudeFolder(async ({ directory, signIn }) => {
    const service = createService();
    await signIn('ada', 'home');
    await service.list();
    await writeFile(path.join(directory, '.credentials.json'), '{}');

    const dropped = await service.list();
    assert.deepEqual(dropped.accounts.map(({ isActive, isExpired }) => [isActive, isExpired]), [[false, true]]);
    await rejectsWithCode(service.switchTo('ada_home'), 'PROVIDER_ACCOUNT_EXPIRED');

    await signIn('ada', 'home', 'again');
    assert.deepEqual((await service.list()).accounts.map(({ isActive, isExpired }) => [isActive, isExpired]), [[true, false]]);
  });
});

test('a sign-in given up halfway brings the previous login back', async () => {
  await withClaudeFolder(async ({ directory, signIn, read }) => {
    const service = createService();
    await signIn('ada', 'home');
    await service.prepareLogin();
    await writeFile(path.join(directory, '.credentials.json'), '{}');

    const during = await service.list();
    assert.deepEqual(during.accounts.map(({ isActive, isExpired }) => [isActive, isExpired]), [[false, false]]);

    assert.deepEqual(activeOf(await service.finishLogin()), ['ada_home']);
    assert.equal((await read('.credentials.json')).claudeAiOauth.refreshToken, 'refresh-ada');
  });
});

test('removes a saved login, but not the one in use', async () => {
  await withClaudeFolder(async ({ directory, signIn }) => {
    const service = createService();
    await signIn('ada', 'home');
    await service.list();
    await signIn('bob', 'work');

    await rejectsWithCode(service.remove('bob_work'), 'PROVIDER_ACCOUNT_IN_USE');
    const list = await service.remove('ada_home');

    assert.deepEqual(list.accounts.map((account) => account.id), ['bob_work']);
    assert.doesNotMatch(await readFile(path.join(directory, 'codecli-accounts.json'), 'utf8'), /refresh-ada/);
    await rejectsWithCode(service.switchTo('ada_home'), 'PROVIDER_ACCOUNT_NOT_FOUND');
  });
});

test('a login caught halfway through a sign-in is not saved', async () => {
  await withClaudeFolder(async ({ directory, signIn }) => {
    const service = createService();
    await signIn('ada', 'home');
    await writeFile(path.join(directory, '.credentials.json'), JSON.stringify({ claudeAiOauth: login('bob', 'work', 'bob') }));

    assert.deepEqual((await service.list()).accounts, []);
  });
});

test('waits for Claude Code to finish saving, and takes over a lock left by a crash', async () => {
  await withClaudeFolder(async ({ directory, signIn, read }) => {
    const service = createService();
    await signIn('ada', 'home');
    await service.list();
    await signIn('bob', 'work');
    const lock = path.join(directory, '.storage-write.lock');
    await mkdir(lock);

    await rejectsWithCode(service.switchTo('ada_home'), 'PROVIDER_ACCOUNT_LOCKED');
    assert.equal((await read('.credentials.json')).claudeAiOauth.refreshToken, 'refresh-bob');

    const longAgo = new Date(Date.now() - 60_000);
    await utimes(lock, longAgo, longAgo);
    assert.deepEqual(activeOf(await service.switchTo('ada_home')), ['ada_home']);
  });
});

test('offers nothing where the stored login is not a file or not in use', async () => {
  await withClaudeFolder(async ({ signIn, directory }) => {
    await signIn('ada', 'home');
    for (const overrides of [{ platform: 'darwin' as const }, { platformMode: true }]) {
      const service = createService(overrides);
      assert.deepEqual(await service.list(), { supported: false, accounts: [] });
      await rejectsWithCode(service.prepareLogin(), 'PROVIDER_ACCOUNTS_UNSUPPORTED');
    }
    process.env.ANTHROPIC_API_KEY = 'in its place';
    assert.deepEqual(await createService().list(), { supported: false, accounts: [] });
    assert.deepEqual((await readdir(directory)).sort(), ['.claude.json', '.credentials.json']);
  });
});

const token = (user: string, plan: string) => [
  'header',
  Buffer.from(JSON.stringify({
    email: `${user}@example.com`,
    'https://api.openai.com/auth': { chatgpt_user_id: user, chatgpt_plan_type: plan },
  })).toString('base64url'),
  'signature',
].join('.');

const codexLogin = (user: string, workspace: string, plan = 'plus') => ({
  auth_mode: 'chatgpt',
  OPENAI_API_KEY: null,
  tokens: { id_token: token(user, plan), access_token: 'access', refresh_token: `refresh-${user}`, account_id: workspace },
  last_refresh: '2026-01-01T00:00:00Z',
});

type CodexFolder = {
  authPath: string;
  service: ReturnType<typeof createProviderAccountsService>;
  restart: () => ReturnType<typeof createProviderAccountsService>;
  signIn: (login: unknown) => Promise<void>;
  readLogin: () => Promise<Record<string, any>>;
};

async function withCodexFolder(run: (folder: CodexFolder) => Promise<void>, config = ''): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'codex-accounts-'));
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = directory;
  const authPath = path.join(directory, 'auth.json');
  const restart = () => createProviderAccountsService(
    createCodexAccountsAdapter({ listBusySessions: async () => [] }),
    { platformMode: false, now: () => NOW },
  );
  try {
    await writeFile(path.join(directory, 'config.toml'), config);
    await run({
      authPath,
      service: restart(),
      restart,
      signIn: (content) => writeFile(authPath, JSON.stringify(content)),
      readLogin: async () => JSON.parse(await readFile(authPath, 'utf8')) as Record<string, any>,
    });
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    await rm(directory, { recursive: true, force: true });
  }
}

test('Codex: names each account from its token, and switches the whole login', async () => {
  await withCodexFolder(async ({ service, signIn, readLogin }) => {
    await signIn(codexLogin('ada', 'personal'));
    await service.list();
    await signIn(codexLogin('ada', 'team', 'business'));
    await service.list();
    await signIn({ auth_mode: 'apikey', OPENAI_API_KEY: 'sk-secret' });
    const list = await service.list();

    assert.deepEqual(list.accounts.slice(0, 2).map(({ id, email, plan }) => [id, email, plan]), [
      ['ada_personal', 'ada@example.com', 'Plus'],
      ['ada_team', 'ada@example.com', 'Business'],
    ]);
    assert.equal(list.accounts[2].email, 'API key');
    assert.equal(list.accounts[2].isActive, true);
    assert.doesNotMatch(JSON.stringify(list), /sk-secret|refresh-/);

    assert.deepEqual(activeOf(await service.switchTo('ada_personal')), ['ada_personal']);
    assert.deepEqual(await readLogin(), codexLogin('ada', 'personal'));
  });
});

test('Codex: a sign-in starts with no login in place, so that it has none to revoke', async () => {
  await withCodexFolder(async ({ authPath, service, signIn, readLogin }) => {
    await signIn(codexLogin('ada', 'personal'));
    await service.prepareLogin();
    await assert.rejects(stat(authPath), { code: 'ENOENT' });

    await signIn(codexLogin('bob', 'personal'));
    const list = await service.finishLogin();
    assert.deepEqual(list.accounts.map(({ id, isActive, isExpired }) => [id, isActive, isExpired]), [
      ['ada_personal', false, false],
      ['bob_personal', true, false],
    ]);
    await service.switchTo('ada_personal');
    assert.deepEqual(await readLogin(), codexLogin('ada', 'personal'));
  });
});

test('Codex: the login set aside comes back when the sign-in is given up, also after a second try or a restart', async () => {
  await withCodexFolder(async ({ service, restart, signIn, readLogin }) => {
    await signIn(codexLogin('ada', 'personal'));
    await service.prepareLogin();
    await service.prepareLogin();
    assert.deepEqual(activeOf(await service.finishLogin()), ['ada_personal']);
    assert.deepEqual(await readLogin(), codexLogin('ada', 'personal'));

    await service.prepareLogin();
    await rejectsWithCode(service.remove('ada_personal'), 'PROVIDER_ACCOUNT_IN_USE');
    assert.deepEqual(activeOf(await restart().list()), ['ada_personal']);
    assert.deepEqual(await readLogin(), codexLogin('ada', 'personal'));
  });
});

test('Codex: a login that cannot be saved is not replaced', async () => {
  await withCodexFolder(async ({ service, signIn, readLogin }) => {
    await signIn(codexLogin('ada', 'personal'));
    await service.list();
    const unknown = { auth_mode: 'something-new', secret: { kept: true } };
    await signIn(unknown);

    await rejectsWithCode(service.switchTo('ada_personal'), 'PROVIDER_ACCOUNT_UNSAVED');
    await rejectsWithCode(service.prepareLogin(), 'PROVIDER_ACCOUNT_UNSAVED');
    assert.deepEqual(await readLogin(), unknown);
  });
});

test('Codex: offers nothing with the login in the keyring or on Bedrock', async () => {
  for (const config of ['cli_auth_credentials_store = "keyring"', 'model_provider = "amazon-bedrock"']) {
    await withCodexFolder(async ({ service, signIn }) => {
      await signIn(codexLogin('ada', 'personal'));
      assert.deepEqual(await service.list(), { supported: false, accounts: [] });
    }, config);
  }
});
