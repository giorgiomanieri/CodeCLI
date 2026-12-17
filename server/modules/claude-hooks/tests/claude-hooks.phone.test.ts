import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { createClaudeHooksRegistry, type WatcherClient } from '../claude-hooks.registry.js';
import { createClaudeHooksRouter } from '../claude-hooks.routes.js';
import { handleTerminalHooksPresence } from '../claude-hooks.websocket.js';

const TOKEN = 'a'.repeat(64);
const client = (): WatcherClient => ({ readyState: 1, send: () => undefined });

/** `inUseMs`: the real clock with a short wait, for what happens after the person leaves. */
async function setup(run: (tools: {
  registry: ReturnType<typeof createClaudeHooksRegistry>;
  clock: { now: number };
  told: string[];
  hook: (route: string, body: Record<string, unknown>, options?: { staysOpen?: boolean }) => Promise<void>;
}) => Promise<void>, inUseMs?: number) {
  const clock = { now: 10_000 };
  const registry = createClaudeHooksRegistry(inUseMs ? { inUseMs } : { now: () => clock.now });
  const told: string[] = [];
  const app = express();
  app.use(express.json(), createClaudeHooksRouter({
    getToken: () => TOKEN,
    registry,
    resolveAppSessionId: (id) => (id === 'claude-1' ? 'app-1' : null),
    notifyUnwatched: (sessionId, toolName) => { told.push(`others ${sessionId} ${toolName}`); },
    notifyPhone: (sessionId, event) => { told.push(`phone ${sessionId} ${JSON.stringify(event)}`); },
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => { server.once('listening', resolve); });
  const hook = async (route: string, body: Record<string, unknown>, options: { staysOpen?: boolean } = {}) => {
    const abort = new AbortController();
    const answer = fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-codecli-hook-token': TOKEN },
      body: JSON.stringify({ session_id: 'claude-1', ...body }),
      signal: abort.signal,
    }).catch(() => undefined);
    // A permission request stays open until it is answered.
    await Promise.race([answer, new Promise((resolve) => { setTimeout(resolve, 100); })]);
    if (!options.staysOpen) abort.abort();
  };
  try {
    await run({ registry, clock, told, hook });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const permission = { tool_name: 'Bash', tool_input: {} };
const PHONE_PERMISSION = 'phone app-1 {"kind":"permission","toolName":"Bash"}';

test('a chat left open on the PC still reaches the phone', async () => {
  await setup(async ({ registry, clock, told, hook }) => {
    const pc = client();
    registry.watchSession(pc, 'app-1');
    registry.notePresence(pc, true);
    clock.now += 121_000;
    await hook('permission-request', permission);
    assert.deepEqual(told, [PHONE_PERMISSION]);
  });
});

test('a chat in use stays silent', async () => {
  await setup(async ({ registry, clock, told, hook }) => {
    const pc = client();
    registry.watchSession(pc, 'app-1');
    registry.notePresence(pc, true);
    clock.now += 119_000;
    await hook('permission-request', permission);
    await hook('tool-activity', { hook_event_name: 'Stop', asks: true });
    assert.deepEqual(told, []);
  });
});

test('a window left, another session and a subagent view do not count as in use', async () => {
  await setup(async ({ registry, told, hook }) => {
    const pc = client();
    const stop = () => hook('tool-activity', { hook_event_name: 'Stop', asks: true });
    registry.watchSession(pc, 'app-1');
    handleTerminalHooksPresence(registry, pc, { active: true });
    handleTerminalHooksPresence(registry, pc, { active: false });
    await stop();
    handleTerminalHooksPresence(registry, pc, { active: true });
    registry.watchSession(pc, 'app-2');
    await stop();
    registry.watchSession(pc, 'app-1', { viewingSubagent: true });
    await stop();
    registry.watchSession(pc, 'app-1');
    await stop();
    registry.removeClient(pc);
    await stop();
    assert.equal(told.length, 4);
  });
});

test('only a turn that ends with a question reaches the phone', async () => {
  await setup(async ({ told, hook }) => {
    await hook('tool-activity', { hook_event_name: 'Stop', asks: true });
    await hook('tool-activity', { hook_event_name: 'Stop', asks: false });
    await hook('tool-activity', { hook_event_name: 'StopFailure', error: 'rate_limit' });
    await hook('tool-activity', { hook_event_name: 'PostToolUse', tool_use_id: 't' });
    await hook('tool-activity', { hook_event_name: 'Stop', asks: true, session_id: 'unknown' });
    assert.deepEqual(told, ['phone app-1 {"kind":"question"}']);
  });
});

test('a question nobody has open reaches the phone and the others', async () => {
  await setup(async ({ told, hook }) => {
    await hook('permission-request', permission);
    assert.deepEqual(told.sort(), ['others app-1 Bash', PHONE_PERMISSION]);
  });
});

const afterLeaving = () => new Promise((resolve) => { setTimeout(resolve, 700); });

test('a question asked while the chat was in use reaches the phone once the person has left', async () => {
  await setup(async ({ registry, told, hook }) => {
    const pc = client();
    registry.watchSession(pc, 'app-1');
    registry.notePresence(pc, true);
    await hook('permission-request', permission, { staysOpen: true });
    assert.deepEqual(told, []);
    await afterLeaving();
    assert.deepEqual(told, [PHONE_PERMISSION]);
    registry.notePresence(pc, true);
    await hook('tool-activity', { hook_event_name: 'Stop', asks: true });
    await afterLeaving();
    assert.deepEqual(told, [PHONE_PERMISSION, 'phone app-1 {"kind":"question"}']);
  }, 400);
});

test('a held question waits for as long as the person keeps using the chat', async () => {
  await setup(async ({ registry, told, hook }) => {
    const pc = client();
    registry.watchSession(pc, 'app-1');
    registry.notePresence(pc, true);
    await hook('tool-activity', { hook_event_name: 'Stop', asks: true });
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    registry.notePresence(pc, true);
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    assert.deepEqual(told, []);
    await afterLeaving();
    assert.equal(told.length, 1);
  }, 400);
});

test('a held question answered in the meantime never rings', async () => {
  await setup(async ({ registry, told, hook }) => {
    const pc = client();
    registry.watchSession(pc, 'app-1');
    registry.notePresence(pc, true);
    // Closed by the hook itself, as when the person answers in the terminal.
    await hook('permission-request', permission);
    await hook('tool-activity', { hook_event_name: 'Stop', asks: true });
    await hook('tool-activity', { hook_event_name: 'UserPromptSubmit' });
    await afterLeaving();
    assert.deepEqual(told, []);
  }, 400);
});
