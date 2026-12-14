import assert from 'node:assert/strict';

import { test } from 'vitest';

import { confirmEndIfAgentsBusy } from '@/modules/shell/utils/agentsBusy';

/** Restarting a terminal whose agents are at work asks first; an idle one restarts at once. */

const MESSAGE = 'Ci sono agenti al lavoro: chiudere comunque?';

test('an idle session restarts without asking', async () => {
  const asked: string[] = [];
  const ok = await confirmEndIfAgentsBusy({
    sessionId: 's1',
    isBusy: async () => false,
    confirm: (message) => { asked.push(message); return false; },
    message: MESSAGE,
  });
  assert.equal(ok, true);
  assert.deepEqual(asked, []);
});

test('a session at work asks, and the answer decides', async () => {
  const asked: string[] = [];
  const yes = await confirmEndIfAgentsBusy({ sessionId: 's1', isBusy: async () => true, confirm: (m) => { asked.push(m); return true; }, message: MESSAGE });
  const no = await confirmEndIfAgentsBusy({ sessionId: 's1', isBusy: async () => true, confirm: () => false, message: MESSAGE });
  assert.equal(yes, true);
  assert.equal(no, false);
  assert.deepEqual(asked, [MESSAGE]);
});

test('a terminal with no session (a plain shell) never asks', async () => {
  const ok = await confirmEndIfAgentsBusy({ sessionId: null, isBusy: async () => true, confirm: () => false, message: MESSAGE });
  assert.equal(ok, true);
});
