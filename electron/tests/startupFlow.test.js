import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import Database from 'better-sqlite3';

import {
  bringToFront,
  checkUpdateThenStart,
  decideAllWindowsClosed,
  decideQuitAsksAboutAgents,
  decideReveal,
  decideWindowClose,
  runStartup,
} from '../startup/flow.js';
import { backupSqliteDatabase, countSqliteUsers, offerLegacyImport } from '../startup/legacyImport.js';

function makeHarness({ ensure, logs = [] } = {}) {
  const calls = { urls: [], errors: [], started: 0 };
  let onState = null;
  const localServer = {
    ensureLocalServer: ensure || (async () => 'http://localhost:3011'),
    getStartupLogs: () => logs,
  };
  const deps = {
    localServer,
    showUrl: async (url, options) => { calls.urls.push({ url, options }); },
    showError: async (error) => { calls.errors.push(error); },
    createSupervisor: (handlers) => {
      onState = handlers.onState;
      return { start: () => { calls.started += 1; } };
    },
  };
  return { deps, calls, emit: (state) => onState(state) };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('bringToFrontOpensAMinimizedWindowAboveTheOthersWithoutPinningIt', () => {
  const calls = [];
  let minimized = true;
  const window = {
    isDestroyed: () => false,
    isMinimized: () => minimized,
    restore: () => { minimized = false; calls.push('restore'); },
    show: () => calls.push('show'),
    focus: () => calls.push('focus'),
    setAlwaysOnTop: (value) => calls.push(`top:${value}`),
  };
  bringToFront(window);
  assert.deepEqual(calls, ['show', 'restore', 'top:true', 'top:false', 'focus']);
  bringToFront(null);
});

test('prepareDataRunsBeforeTheServerAndItsErrorDoesNotStopStartup', async () => {
  const order = [];
  const { deps, calls } = makeHarness({ ensure: async () => { order.push('server'); return 'http://localhost:3011'; } });
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await runStartup({ ...deps, prepareData: async () => { order.push('import'); throw new Error('disco pieno'); } });
    assert.equal(result.ok, true);
  } finally {
    console.error = originalError;
  }
  assert.deepEqual(order, ['import', 'server']);
  assert.equal(calls.urls.length, 1);
});

test('showsUrlWhenServerStarts', async () => {
  const { deps, calls } = makeHarness();
  const result = await runStartup(deps);
  assert.equal(result.ok, true);
  assert.deepEqual(calls.urls, [{ url: 'http://localhost:3011', options: undefined }]);
  assert.deepEqual(calls.errors, []);
  assert.equal(calls.started, 1);
});

test('showsErrorWithLastLogLinesOnFailure', async () => {
  const logs = Array.from({ length: 30 }, (_, i) => `riga ${i + 1}`);
  const { deps, calls } = makeHarness({ ensure: async () => { throw new Error('porta occupata'); }, logs });
  const result = await runStartup(deps);
  assert.equal(result.ok, false);
  assert.deepEqual(calls.urls, []);
  assert.equal(calls.started, 0);
  assert.equal(calls.errors.length, 1);
  assert.equal(calls.errors[0].message, 'porta occupata');
  assert.equal(calls.errors[0].logs.length, 20);
  assert.equal(calls.errors[0].logs[0], 'riga 11');
  assert.equal(calls.errors[0].logs[19], 'riga 30');
});

test('retryRunsStartupAgain', async () => {
  let attempts = 0;
  const { deps, calls } = makeHarness({
    ensure: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('non parte');
      return 'http://localhost:3011';
    },
  });
  assert.equal((await runStartup(deps)).ok, false);
  assert.equal((await runStartup(deps)).ok, true);
  assert.equal(calls.errors.length, 1);
  assert.equal(calls.urls.length, 1);
});

test('supervisorFailedShowsError', async () => {
  const { deps, calls, emit } = makeHarness({ logs: ['a', 'b'] });
  await runStartup(deps);
  emit({ status: 'restarting', attempts: 1 });
  assert.equal(calls.errors.length, 0);
  emit({ status: 'failed', attempts: 3 });
  await flush();
  assert.equal(calls.errors.length, 1);
  assert.deepEqual(calls.errors[0].logs, ['a', 'b']);
});

test('supervisorOkAfterRestartReloadsWindow', async () => {
  const { deps, calls, emit } = makeHarness();
  await runStartup(deps);
  emit({ status: 'restarting', attempts: 1 });
  emit({ status: 'ok', attempts: 1, url: 'http://localhost:3002' });
  await flush();
  assert.equal(calls.errors.length, 0);
  assert.deepEqual(calls.urls[1], { url: 'http://localhost:3002', options: { reload: true } });
});

test('closingWindowHidesItUnlessQuitting', () => {
  assert.equal(decideWindowClose({ quitRequested: false }), 'hide');
  assert.equal(decideWindowClose({ quitRequested: true }), 'close');
});

test('supervisorOkWithoutRestartDoesNotReload', async () => {
  const { deps, calls, emit } = makeHarness();
  await runStartup(deps);
  emit({ status: 'ok', attempts: 0 });
  await flush();
  assert.equal(calls.urls.length, 1);
});

test('afterAHiddenStartRelaunchOrTrayClickCreatesTheWindow', () => {
  assert.equal(decideReveal(null), 'create');
  assert.equal(decideReveal({ isDestroyed: () => true }), 'create');
});

test('anExistingWindowIsShownOrFocused', () => {
  assert.equal(decideReveal({ isDestroyed: () => false, isVisible: () => false }), 'show');
  assert.equal(decideReveal({ isDestroyed: () => false, isVisible: () => true }), 'focus');
});

test('closingTheLastWindowKeepsTheAppInTheTray', () => {
  assert.equal(decideAllWindowsClosed({ quitRequested: false }), 'stay');
  assert.equal(decideAllWindowsClosed({ quitRequested: true }), 'quit');
});

test('quittingAsksAboutAgentsWheneverTheServerIsTheAppsEvenIfKeptOn', () => {
  assert.equal(decideQuitAsksAboutAgents({ ownsServer: true, keepServerRunning: false }), true);
  // Kept on, the server outlives the app, but quitting is still where sessions can be lost.
  assert.equal(decideQuitAsksAboutAgents({ ownsServer: true, keepServerRunning: true }), true);
  assert.equal(decideQuitAsksAboutAgents({ ownsServer: false, keepServerRunning: false }), false);
});

test('importFailedOnceIsOfferedAgainOnTheNextStartupAndReplacesTheFreshEmptyDatabase', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'codecli-startup-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  const dataDir = path.join(home, '.codecli');
  const legacyDir = path.join(home, '.cloudcli');
  await fs.mkdir(legacyDir, { recursive: true });
  const legacy = new Database(path.join(legacyDir, 'auth.db'));
  legacy.exec('CREATE TABLE users (name TEXT)');
  legacy.prepare('INSERT INTO users VALUES (?)').run('giorgio');
  legacy.close();

  const runtime = { command: process.execPath, env: {} };
  const countUsers = (file) => countSqliteUsers(file, runtime);
  let failBackup = true;
  let asked = 0;
  const prepareData = () => offerLegacyImport({
    dataDir,
    legacyDir,
    countUsers,
    stopServer: async () => {},
    ask: async () => { asked += 1; return true; },
    backupDatabase: async (source, target) => {
      if (failBackup) throw new Error('disco pieno');
      await backupSqliteDatabase(source, target, runtime);
    },
  });
  // The server creates ~/.codecli with an empty database when it starts.
  const ensure = async () => {
    await fs.mkdir(dataDir, { recursive: true });
    if (!(await fs.stat(path.join(dataDir, 'auth.db')).then(() => true, () => false))) {
      const db = new Database(path.join(dataDir, 'auth.db'));
      db.exec('CREATE TABLE IF NOT EXISTS users (name TEXT)');
      db.close();
    }
    return 'http://localhost:3011';
  };

  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal((await runStartup({ ...makeHarness({ ensure }).deps, prepareData })).ok, true);
  } finally {
    console.error = originalError;
  }
  assert.equal(await countUsers(path.join(dataDir, 'auth.db')), 0);

  failBackup = false;
  assert.equal((await runStartup({ ...makeHarness({ ensure }).deps, prepareData })).ok, true);
  assert.equal(asked, 2);
  assert.equal(await countUsers(path.join(dataDir, 'auth.db')), 1);

  // Done once: the third startup asks nothing.
  assert.equal((await runStartup({ ...makeHarness({ ensure }).deps, prepareData })).ok, true);
  assert.equal(asked, 2);
});

function updateHarness({ check = async () => {}, quitting = false } = {}) {
  const order = [];
  const deps = {
    checkForUpdate: async () => { order.push('check'); await check(); },
    onCheckError: async (error) => { order.push(`error:${error.message}`); },
    isQuitting: () => quitting,
    startServer: async () => { order.push('server'); },
  };
  return { order, deps };
}

test('checkUpdateThenStart: the server starts only after the update check', async () => {
  let finishCheck;
  const { order, deps } = updateHarness({ check: () => new Promise((resolve) => { finishCheck = resolve; }) });
  const running = checkUpdateThenStart(deps);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ['check']);
  finishCheck();
  assert.equal(await running, true);
  assert.deepEqual(order, ['check', 'server']);
});

test('checkUpdateThenStart: a failed check or install is told, then the server starts', async () => {
  const { order, deps } = updateHarness({ check: async () => { throw new Error('rete'); } });
  assert.equal(await checkUpdateThenStart(deps), true);
  assert.deepEqual(order, ['check', 'error:rete', 'server']);
});

test('checkUpdateThenStart: no server once the installer has made the app quit', async () => {
  const { order, deps } = updateHarness({ quitting: true });
  assert.equal(await checkUpdateThenStart(deps), false);
  assert.deepEqual(order, ['check']);
});
