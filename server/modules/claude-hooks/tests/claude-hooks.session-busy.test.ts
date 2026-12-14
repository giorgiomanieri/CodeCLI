import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { SUBAGENT_RECENT_WRITE_MS, createAgentsBusyRouter, createSessionBusyCheck, idleCloseMsFor } from '../claude-hooks.session-busy.js';

test('session busy: an open turn or a running subagent is busy, an idle session is not', () => {
  const busyActivity = new Set(['app-busy']);
  const recentWrites = new Set(['claude-bg']);
  const asked: Array<[string, number]> = [];
  const isBusy = createSessionBusyCheck({
    isActivityBusy: (id) => busyActivity.has(id),
    providerSessionIdOf: (id) => (id === 'app-bg' ? 'claude-bg' : id === 'app-idle' ? 'claude-idle' : null),
    hasRecentSubagentWrite: (id, withinMs) => { asked.push([id, withinMs]); return recentWrites.has(id); },
  });

  assert.equal(isBusy('app-busy'), true);
  assert.equal(isBusy('app-bg'), true, 'a background subagent wrote in the last 2 minutes');
  assert.equal(isBusy('app-idle'), false);
  assert.equal(isBusy(null), false);
  assert.deepEqual(asked.at(-1), ['claude-idle', SUBAGENT_RECENT_WRITE_MS]);
  assert.equal(SUBAGENT_RECENT_WRITE_MS, 120_000);
});

test('idle close preference: never (and anything unknown) keeps sessions, 2h ends them after two hours', () => {
  assert.equal(idleCloseMsFor('never'), null);
  assert.equal(idleCloseMsFor(undefined), null, 'the default is never');
  assert.equal(idleCloseMsFor('30m'), null, 'no 30 minute option');
  assert.equal(idleCloseMsFor('2h'), 2 * 60 * 60 * 1000);
});

test('agents busy route: lists the live sessions at work, or answers for one session', async () => {
  const app = express();
  app.use('/busy', createAgentsBusyRouter({
    listLiveSessionIds: () => ['a', 'b', 'c'],
    isSessionBusy: (id) => id === 'b',
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const all = await (await fetch(`http://127.0.0.1:${port}/busy`)).json();
    assert.deepEqual(all, { busy: true, busySessionIds: ['b'] });
    const one = await (await fetch(`http://127.0.0.1:${port}/busy?sessionId=c`)).json();
    assert.deepEqual(one, { busy: false, busySessionIds: [] });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
