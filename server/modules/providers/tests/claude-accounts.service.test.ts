import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createClaudeAccountsService } from '@/modules/providers/services/claude-accounts.service.js';
import { AppError } from '@/shared/utils.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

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
  const previous = process.env.CLAUDE_CONFIG_DIR;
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
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
}

const createService = (overrides: Parameters<typeof createClaudeAccountsService>[0] = {}) => createClaudeAccountsService({
  platform: 'linux',
  platformMode: false,
  isLoginBypassed: async () => false,
  listBusySessions: async () => [],
  now: () => NOW,
  lockWaitMs: 200,
  ...overrides,
});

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
      error instanceof AppError && error.code === 'CLAUDE_ACCOUNT_BUSY' && error.params?.sessions === 'One, Two, Three (+1)');
    await rejectsWithCode(service.prepareLogin(), 'CLAUDE_ACCOUNT_BUSY');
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
    await rejectsWithCode(service.switchTo('ada_home'), 'CLAUDE_ACCOUNT_EXPIRED');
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
    await rejectsWithCode(service.switchTo('ada_home'), 'CLAUDE_ACCOUNT_EXPIRED');

    await signIn('ada', 'home', 'again');
    assert.deepEqual((await service.list()).accounts.map(({ isActive, isExpired }) => [isActive, isExpired]), [[true, false]]);
  });
});

test('a sign-in given up halfway leaves the saved login usable', async () => {
  await withClaudeFolder(async ({ directory, signIn }) => {
    const service = createService();
    await signIn('ada', 'home');
    await service.prepareLogin();
    await writeFile(path.join(directory, '.credentials.json'), '{}');

    assert.deepEqual((await service.list()).accounts.map((account) => account.isExpired), [false]);
    assert.deepEqual(activeOf(await service.switchTo('ada_home')), ['ada_home']);
  });
});

test('removes a saved login, but not the one in use', async () => {
  await withClaudeFolder(async ({ directory, signIn }) => {
    const service = createService();
    await signIn('ada', 'home');
    await service.list();
    await signIn('bob', 'work');

    await rejectsWithCode(service.remove('bob_work'), 'CLAUDE_ACCOUNT_IN_USE');
    const list = await service.remove('ada_home');

    assert.deepEqual(list.accounts.map((account) => account.id), ['bob_work']);
    assert.doesNotMatch(await readFile(path.join(directory, 'codecli-accounts.json'), 'utf8'), /refresh-ada/);
    await rejectsWithCode(service.switchTo('ada_home'), 'CLAUDE_ACCOUNT_NOT_FOUND');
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

    await rejectsWithCode(service.switchTo('ada_home'), 'CLAUDE_ACCOUNT_LOCKED');
    assert.equal((await read('.credentials.json')).claudeAiOauth.refreshToken, 'refresh-bob');

    const longAgo = new Date(Date.now() - 60_000);
    await utimes(lock, longAgo, longAgo);
    assert.deepEqual(activeOf(await service.switchTo('ada_home')), ['ada_home']);
  });
});

test('offers nothing where the stored login is not a file or not in use', async () => {
  await withClaudeFolder(async ({ signIn, directory }) => {
    await signIn('ada', 'home');
    for (const overrides of [{ platform: 'darwin' as const }, { platformMode: true }, { isLoginBypassed: async () => true }]) {
      const service = createService(overrides);
      assert.deepEqual(await service.list(), { supported: false, accounts: [] });
      await rejectsWithCode(service.prepareLogin(), 'CLAUDE_ACCOUNTS_UNSUPPORTED');
    }
    assert.deepEqual((await readdir(directory)).sort(), ['.claude.json', '.credentials.json']);
  });
});
