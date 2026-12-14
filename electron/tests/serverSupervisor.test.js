import assert from 'node:assert/strict';
import test from 'node:test';

import { ServerSupervisor } from '../serverSupervisor.js';

function makeHarness({ health = [], restart, canRestart = () => true, now, onState, isProcessAlive, canConnect } = {}) {
  const queue = [...health];
  const states = [];
  const calls = { restart: 0 };
  let tickFn = null;
  const timers = {
    setInterval: (fn) => {
      tickFn = fn;
      return 1;
    },
    clearInterval: () => {
      tickFn = null;
    },
  };
  const supervisor = new ServerSupervisor({
    checkHealth: async () => (queue.length ? queue.shift() : true),
    restart: async () => {
      calls.restart += 1;
      return restart ? restart(calls.restart) : 'http://localhost:3002';
    },
    canRestart,
    onState: (s) => {
      states.push(s);
      onState?.(s);
    },
    timers,
    ...(now ? { now } : {}),
    ...(isProcessAlive ? { isProcessAlive } : {}),
    ...(canConnect ? { canConnect } : {}),
  });
  supervisor.start();
  const tick = async (n = 1) => {
    for (let i = 0; i < n; i += 1) await tickFn();
  };
  return { supervisor, states, calls, tick, setHealth: (h) => queue.push(...h) };
}

test('restartsAfterThreeFailedChecks', async () => {
  const h = makeHarness({ health: [false, false, false] });
  await h.tick(3);
  assert.equal(h.calls.restart, 1);
  assert.deepEqual(h.states.map((s) => s.status), ['restarting', 'ok']);
  assert.equal(h.states[1].url, 'http://localhost:3002');
});

test('singleBlipDoesNotRestart', async () => {
  const h = makeHarness({ health: [false, true, false, true] });
  await h.tick(4);
  assert.equal(h.calls.restart, 0);
  assert.deepEqual(h.states, []);
});

test('givesUpAfterMaxRestarts', async () => {
  const h = makeHarness({
    health: Array(20).fill(false),
    restart: () => Promise.reject(new Error('boom')),
  });
  await h.tick(10);
  assert.equal(h.calls.restart, 3);
  assert.equal(h.states.at(-1).status, 'failed');
  assert.equal(h.states.at(-1).attempts, 3);

  h.supervisor.resetFailures();
  await h.tick(3);
  assert.equal(h.calls.restart, 4);
});

test('neverRestartsForeignServer', async () => {
  const h = makeHarness({ health: [false, false, false, false], canRestart: () => false });
  await h.tick(4);
  assert.equal(h.calls.restart, 0);
  assert.deepEqual(h.states.map((s) => s.status), ['down']);

  await h.tick(1);
  assert.deepEqual(h.states.map((s) => s.status), ['down', 'ok']);
});

test('stopClearsTheTimer', async () => {
  const h = makeHarness();
  h.supervisor.stop();
  assert.equal(h.supervisor.handle, null);
});

test('aCrashLoopReachesFailedEvenWhenEachRestartSucceeds', async () => {
  const down = [false, false, false];
  const h = makeHarness({ health: [...down, ...down, ...down, ...down] });
  await h.tick(12);
  assert.equal(h.calls.restart, 3);
  assert.equal(h.states.at(-1).status, 'failed');
  assert.equal(h.supervisor.gaveUp, true);
});

test('restartsFarApartInTimeDoNotAddUpToFailed', async () => {
  let clock = 0;
  const down = [false, false, false];
  const h = makeHarness({ health: [...down, ...down, ...down, ...down], now: () => clock });
  for (let cycle = 0; cycle < 4; cycle += 1) {
    await h.tick(3);
    clock += 11 * 60 * 1000;
  }
  assert.equal(h.calls.restart, 4);
  assert.notEqual(h.states.at(-1).status, 'failed');
});

test('aThrowingStateListenerDoesNotBreakTheTick', async () => {
  const h = makeHarness({
    health: [false, false, false],
    onState: () => {
      throw new Error('listener broke');
    },
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    await h.tick(3);
  } finally {
    console.error = originalError;
  }
  assert.equal(h.supervisor.busy, false);
  await h.tick(1);
});

test('aLiveButSlowServerIsNeverRestartedWhileItsPortAccepts', async () => {
  let clock = 0;
  const h = makeHarness({
    health: Array(30).fill(false),
    now: () => clock,
    isProcessAlive: async () => true,
    canConnect: async () => true,
  });
  for (let i = 0; i < 30; i += 1) {
    await h.tick(1);
    clock += 5000;
  }
  assert.equal(h.calls.restart, 0, 'busy but alive: its terminals are not killed');
  assert.deepEqual(h.states.map((s) => s.status), ['slow']);
});

test('aLiveServerSilentForAMinuteWithAClosedPortIsRestarted', async () => {
  let clock = 0;
  const h = makeHarness({
    health: Array(30).fill(false),
    now: () => clock,
    isProcessAlive: async () => true,
    canConnect: async () => false,
  });
  // Checks at 0, 5 s, ... 55 s: not yet a minute of failures.
  for (let i = 0; i < 12; i += 1) {
    await h.tick(1);
    clock += 5000;
  }
  assert.equal(h.calls.restart, 0);
  assert.equal(h.states.at(-1).status, 'slow');
  await h.tick(1); // 60 s
  assert.equal(h.calls.restart, 1);
  assert.deepEqual(h.states.slice(-2).map((s) => s.status), ['restarting', 'ok']);
});

test('aSlowServerThatAnswersAgainIsOkWithoutARestart', async () => {
  const h = makeHarness({
    health: [false, false, false, true],
    isProcessAlive: async () => true,
    canConnect: async () => true,
  });
  await h.tick(4);
  assert.equal(h.calls.restart, 0);
  assert.deepEqual(h.states.map((s) => s.status), ['slow', 'ok']);
});

test('aDeadProcessIsRestartedAfterThreeFailedChecks', async () => {
  const h = makeHarness({
    health: [false, false, false],
    isProcessAlive: async () => false,
    canConnect: async () => true,
  });
  await h.tick(3);
  assert.equal(h.calls.restart, 1);
});
