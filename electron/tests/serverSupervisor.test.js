import assert from 'node:assert/strict';
import test from 'node:test';

import { ServerSupervisor } from '../serverSupervisor.js';

function makeHarness({ health = [], restart, canRestart = () => true } = {}) {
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
    onState: (s) => states.push(s),
    timers,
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
