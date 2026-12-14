import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decideAllWindowsClosed,
  decideQuitAsksAboutAgents,
  decideReveal,
  decideWindowClose,
  runStartup,
} from '../startup/flow.js';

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
