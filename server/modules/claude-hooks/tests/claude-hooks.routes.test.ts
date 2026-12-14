import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { createClaudeHooksRegistry, type WatcherClient } from '../claude-hooks.registry.js';
import { createClaudeHooksRouter, isLoopbackAddress } from '../claude-hooks.routes.js';

const TOKEN = 'a'.repeat(64);

function fakeClient(): WatcherClient & { sent: any[] } {
  const sent: any[] = [];
  return { sent, readyState: 1, send(data: string) { sent.push(JSON.parse(data)); } };
}

async function withServer(
  registry = createClaudeHooksRegistry(),
  run: (url: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());
  app.use('/api/claude-hooks', createClaudeHooksRouter({
    getToken: () => TOKEN,
    registry,
    // Claude's id 'claude-1' belongs to app session 'app-1'.
    resolveAppSessionId: (id) => (id === 'claude-1' ? 'app-1' : null),
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}/api/claude-hooks`);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

function post(url: string, body: unknown, token: string | null = TOKEN, signal?: AbortSignal) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-cloudcli-hook-token': token } : {}) },
    body: JSON.stringify(body),
    signal,
  });
}

const permissionBody = { hook_event_name: 'PermissionRequest', session_id: 'claude-1', tool_name: 'Bash', tool_input: { command: 'mkdir x' } };

test('claude-hooks routes: isLoopbackAddress accepts only loopback', () => {
  for (const ok of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopbackAddress(ok), true, ok);
  for (const no of ['192.168.1.5', '10.0.0.1', '', undefined]) assert.equal(isLoopbackAddress(no), false, String(no));
});

test('claude-hooks routes: missing or wrong token is 401', async () => {
  await withServer(undefined, async (url) => {
    assert.equal((await post(`${url}/notification`, {}, null)).status, 401);
    assert.equal((await post(`${url}/notification`, {}, 'b'.repeat(64))).status, 401);
  });
});

test('claude-hooks routes: permission-request with no watcher answers null at once', async () => {
  await withServer(undefined, async (url) => {
    const res = await post(`${url}/permission-request`, permissionBody);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { decision: null });
  });
});

test('claude-hooks routes: unknown Claude session id counts as no watcher', async () => {
  const registry = createClaudeHooksRegistry();
  registry.watchSession(fakeClient(), 'app-1');
  await withServer(registry, async (url) => {
    const res = await post(`${url}/permission-request`, { ...permissionBody, session_id: 'other' });
    assert.deepEqual(await res.json(), { decision: null });
  });
});

test('claude-hooks routes: a watcher gets the request under the app id and the decision comes back', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  await withServer(registry, async (url) => {
    const pending = post(`${url}/permission-request`, permissionBody);
    while (client.sent.length === 0) await new Promise((r) => setTimeout(r, 10));
    const event = client.sent[0];
    assert.equal(event.kind, 'permission_request');
    assert.equal(event.sessionId, 'app-1');
    assert.equal(event.toolName, 'Bash');
    assert.deepEqual(event.input, { command: 'mkdir x' });
    assert.deepEqual(event.context, { source: 'terminal-hook' });
    registry.resolvePermission(event.requestId, { behavior: 'allow' });
    assert.deepEqual(await (await pending).json(), { decision: { behavior: 'allow' } });
  });
});

test('claude-hooks routes: closing the hook request cancels it and tells the watchers', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  await withServer(registry, async (url) => {
    const controller = new AbortController();
    const pending = post(`${url}/permission-request`, permissionBody, TOKEN, controller.signal).catch(() => null);
    while (client.sent.length === 0) await new Promise((r) => setTimeout(r, 10));
    const { requestId } = client.sent[0];
    controller.abort();
    await pending;
    while (client.sent.length < 2) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(client.sent[1], { kind: 'permission_cancelled', sessionId: 'app-1', requestId });
    assert.equal(registry.isHookRequest(requestId), false);
  });
});

test('claude-hooks routes: notification reaches the watcher as terminal_attention', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  await withServer(registry, async (url) => {
    const res = await post(`${url}/notification`, {
      hook_event_name: 'Notification', session_id: 'claude-1', message: 'Claude needs your permission', notification_type: 'permission_prompt',
    });
    assert.equal(res.status, 204);
    assert.equal(client.sent[0].kind, 'terminal_attention');
    assert.equal(client.sent[0].sessionId, 'app-1');
    assert.equal(client.sent[0].notificationType, 'permission_prompt');
    assert.equal(client.sent[0].message, 'Claude needs your permission');
    assert.equal(typeof client.sent[0].timestamp, 'number');
  });
});
