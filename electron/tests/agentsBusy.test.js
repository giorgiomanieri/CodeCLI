import assert from 'node:assert/strict';
import test from 'node:test';

import { AGENTS_BUSY_MESSAGE, confirmIfAgentsBusy, fetchBusyAgentCount } from '../agentsBusy.js';

test('quitting with agents at work asks, and the answer decides', async () => {
  const asked = [];
  const ask = (answer) => async (message, count) => { asked.push([message, count]); return answer; };
  assert.equal(await confirmIfAgentsBusy({ endsServer: true, countBusy: async () => 2, ask: ask(true) }), true);
  assert.equal(await confirmIfAgentsBusy({ endsServer: true, countBusy: async () => 1, ask: ask(false) }), false);
  assert.deepEqual(asked, [[AGENTS_BUSY_MESSAGE, 2], [AGENTS_BUSY_MESSAGE, 1]]);
  assert.equal(AGENTS_BUSY_MESSAGE, 'Ci sono agenti al lavoro: chiudere comunque?');
});

test('nothing at work, or a server that stays on, quits without asking', async () => {
  let asked = 0;
  const ask = async () => { asked += 1; return false; };
  assert.equal(await confirmIfAgentsBusy({ endsServer: true, countBusy: async () => 0, ask }), true);
  assert.equal(await confirmIfAgentsBusy({ endsServer: false, countBusy: async () => 3, ask }), true);
  assert.equal(asked, 0);
});

test('fetchBusyAgentCount reads the loopback route, and is 0 when the server does not answer', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return { ok: true, json: async () => ({ busy: true, busySessionIds: ['a', 'b'] }) };
  };
  assert.equal(await fetchBusyAgentCount('http://127.0.0.1:3101', { fetchImpl }), 2);
  assert.deepEqual(urls, ['http://127.0.0.1:3101/api/local/agents-busy']);
  assert.equal(await fetchBusyAgentCount('http://127.0.0.1:3101', { fetchImpl: async () => { throw new Error('down'); } }), 0);
  assert.equal(await fetchBusyAgentCount(null), 0);
});
