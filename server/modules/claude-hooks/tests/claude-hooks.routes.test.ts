import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { createClaudeHooksRegistry, type WatcherClient } from '../claude-hooks.registry.js';
import { createClaudeHooksRouter, isLoopbackAddress } from '../claude-hooks.routes.js';
import { createAppSessionResolver } from '../claude-hooks.session-resolver.js';
import { realDependencies, runHook } from '../hook-cli.js';

const TOKEN = 'a'.repeat(64);

function fakeClient(): WatcherClient & { sent: any[] } {
  const sent: any[] = [];
  return { sent, readyState: 1, send(data: string) { sent.push(JSON.parse(data)); } };
}

type RouterOverrides = Partial<Parameters<typeof createClaudeHooksRouter>[0]>;

async function withServer(
  registry = createClaudeHooksRegistry(),
  run: (url: string) => Promise<void>,
  overrides: RouterOverrides = {},
) {
  const app = express();
  app.use(express.json());
  app.use('/api/claude-hooks', createClaudeHooksRouter({
    getToken: () => TOKEN,
    registry,
    // Claude's id 'claude-1' belongs to app session 'app-1'.
    resolveAppSessionId: (id) => (id === 'claude-1' ? 'app-1' : null),
    ...overrides,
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
    headers: { 'content-type': 'application/json', ...(token ? { 'x-codecli-hook-token': token } : {}) },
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

const waitFor = async (check: () => boolean) => {
  while (!check()) await new Promise((r) => setTimeout(r, 10));
};

test('claude-hooks routes: a request that arrives with no watcher stays pending, notifies, and a later watcher answers it', async () => {
  const registry = createClaudeHooksRegistry();
  const notified: Array<{ sessionId: string; toolName: string }> = [];
  await withServer(registry, async (url) => {
    const pending = post(`${url}/permission-request`, permissionBody);
    await waitFor(() => notified.length > 0);
    assert.deepEqual(notified, [{ sessionId: 'app-1', toolName: 'Bash' }]);
    const client = fakeClient();
    registry.watchSession(client, 'app-1');
    assert.equal(client.sent[0].kind, 'permission_request');
    registry.resolvePermission(client.sent[0].requestId, { behavior: 'allow' });
    assert.deepEqual(await (await pending).json(), { decision: { behavior: 'allow' } });
  }, { notifyUnwatched: (sessionId, toolName) => notified.push({ sessionId, toolName }) });
});

test('claude-hooks routes: a watched request sends no notification', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  const notified: string[] = [];
  await withServer(registry, async (url) => {
    const pending = post(`${url}/permission-request`, permissionBody);
    await waitFor(() => client.sent.length > 0);
    registry.resolvePermission(client.sent[0].requestId, { behavior: 'allow' });
    await pending;
    assert.deepEqual(notified, []);
  }, { notifyUnwatched: (sessionId) => notified.push(sessionId) });
});

test('claude-hooks routes: the app session id sent by the hook maps a Claude id the app does not know', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  const seen: Array<[string, string | undefined]> = [];
  await withServer(registry, async (url) => {
    const pending = post(`${url}/permission-request`, { ...permissionBody, session_id: 'after-clear', app_session_id: 'app-1' });
    await waitFor(() => client.sent.length > 0);
    assert.equal(client.sent[0].sessionId, 'app-1');
    registry.resolvePermission(client.sent[0].requestId, { behavior: 'allow' });
    await pending;
  }, {
    resolveAppSessionId: (id, appSessionId) => {
      seen.push([id, appSessionId]);
      return id === 'claude-1' || appSessionId === 'app-1' ? 'app-1' : null;
    },
  });
  assert.deepEqual(seen, [['after-clear', 'app-1']]);
});

test('claude-hooks routes: a request nobody answers expires on the server and the watchers are told', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  await withServer(registry, async (url) => {
    const res = await post(`${url}/permission-request`, permissionBody);
    assert.deepEqual(await res.json(), { decision: null });
    await waitFor(() => client.sent.length > 1);
    assert.equal(client.sent[1].kind, 'permission_cancelled');
    assert.equal(client.sent[1].reason, 'timeout');
    assert.equal(registry.isHookRequest(client.sent[0].requestId), false);
  }, { pendingTimeoutMs: 50 });
});

test('claude-hooks routes: a hook installed before the rename still authenticates with x-cloudcli-hook-token', async () => {
  await withServer(undefined, async (url) => {
    const res = await fetch(`${url}/notification`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cloudcli-hook-token': TOKEN },
      body: JSON.stringify({ hook_event_name: 'Notification', session_id: 'claude-1' }),
    });
    assert.equal(res.status, 204);
  });
});

test('claude-hooks routes: the real hook stays silent at once for a session of another app (CloudCLI)', async () => {
  const registry = createClaudeHooksRegistry();
  const watcher = fakeClient();
  registry.watchSession(watcher, 'app-1');
  await withServer(registry, async (url) => {
    const port = Number(new URL(url).port);
    const hookDeps = { ...realDependencies, readDescriptor: async () => ({ port, token: TOKEN }) };
    // No CODECLI_APP_SESSION_ID (CloudCLI's own id is ignored) and a Claude id this server does not know.
    const env = { CLOUDCLI_APP_SESSION_ID: 'app-1' };
    const started = Date.now();
    for (const event of ['PermissionRequest', 'Notification', 'PreToolUse']) {
      const input = JSON.stringify({ ...permissionBody, hook_event_name: event, session_id: 'other-app-session' });
      assert.equal(await runHook(input, hookDeps, env), '', event);
    }
    assert.ok(Date.now() - started < 2000, 'the hook does not wait for an answer');
    assert.equal(registry.hasOpenPermission('app-1'), false);
    assert.deepEqual(watcher.sent.filter((m) => m.type !== 'claude_hooks_activity'), []);
  });
});

test('claude-hooks routes: the real hook waits for the answer without fetch, which gives up after five minutes', async (t) => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  await withServer(registry, async (url) => {
    const port = Number(new URL(url).port);
    const hookDeps = { ...realDependencies, readDescriptor: async () => ({ port, token: TOKEN }) };
    t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Headers Timeout Error'); });
    let hasEnded = false;
    const printed = runHook(JSON.stringify(permissionBody), hookDeps, {}).finally(() => { hasEnded = true; });
    await waitFor(() => hasEnded || client.sent.length > 0);
    assert.equal(client.sent.length, 1, 'the question reached the chat');
    registry.resolvePermission(client.sent[0].requestId, { behavior: 'allow' });
    assert.match(await printed, /"behavior":"allow"/);
  });
});

test('claude-hooks routes: the real hook stops waiting at its own timeout, and refuses an error answer', async () => {
  await withServer(undefined, async (url) => {
    await assert.rejects(realDependencies.post(`${url}/permission-request`, permissionBody, TOKEN, 50));
    await assert.rejects(realDependencies.post(`${url}/notification`, {}, 'b'.repeat(64), 2000), /HTTP 401/);
    assert.equal(await realDependencies.post(`${url}/notification`, {}, TOKEN, 2000), null);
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
    assert.deepEqual(client.sent[1], { kind: 'permission_cancelled', sessionId: 'app-1', requestId, reason: 'cancelled' });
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

const KNOWN = '11111111-1111-4111-8111-111111111111';
const NESTED = '44444444-4444-4444-8444-444444444444';
const AFTER_CLEAR = '22222222-2222-4222-8222-222222222222';

function sessionsFake() {
  const rows = [{ session_id: 'app-1', provider: 'claude', provider_session_id: KNOWN as string | null }];
  return {
    getSessionByProviderSessionId: (id: string) => rows.find((row) => row.provider_session_id === id) ?? null,
    getSessionById: (id: string) => rows.find((row) => row.session_id === id) ?? null,
    replaceProviderSession: (sessionId: string, providerSessionId: string) => {
      const row = rows.find((r) => r.session_id === sessionId);
      if (row) row.provider_session_id = providerSessionId;
    },
  };
}

test('claude-hooks routes: a nested claude carrying the session\'s app id shows no card and gets no decision', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  const notified: string[] = [];
  await withServer(registry, async (url) => {
    const response = await post(`${url}/permission-request`, { ...permissionBody, session_id: NESTED, app_session_id: 'app-1' });
    assert.deepEqual(await response.json(), { decision: null });
    await post(`${url}/tool-activity`, { hook_event_name: 'PreToolUse', session_id: NESTED, app_session_id: 'app-1', tool_name: 'Bash', tool_use_id: 'n1' });
    assert.deepEqual(client.sent.filter((message) => message.kind === 'permission_request'), []);
    assert.deepEqual(notified, []);
  }, { resolveAppSessionId: createAppSessionResolver(sessionsFake()), notifyUnwatched: (sessionId) => notified.push(sessionId) });
});

test('claude-hooks routes: after SessionEnd(clear), the SessionStart(clear) lets the new id speak for the session', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  const resolver = createAppSessionResolver(sessionsFake());
  const ends: Array<[string, string]> = [];
  const starts: Array<[string, string, string | undefined]> = [];
  await withServer(registry, async (url) => {
    await post(`${url}/tool-activity`, { hook_event_name: 'SessionEnd', session_id: KNOWN, app_session_id: 'app-1', reason: 'clear' });
    await waitFor(() => ends.length > 0);
    await post(`${url}/tool-activity`, { hook_event_name: 'SessionStart', session_id: AFTER_CLEAR, app_session_id: 'app-1', source: 'clear' });
    await waitFor(() => starts.length > 0);
    const pending = post(`${url}/permission-request`, { ...permissionBody, session_id: AFTER_CLEAR, app_session_id: 'app-1' });
    await waitFor(() => client.sent.some((message) => message.kind === 'permission_request'));
    const request = client.sent.find((message) => message.kind === 'permission_request');
    assert.equal(request.sessionId, 'app-1');
    registry.resolvePermission(request.requestId, { behavior: 'allow' });
    await pending;
  }, {
    resolveAppSessionId: resolver,
    noteSessionEnd: (claudeSessionId, reason) => {
      ends.push([claudeSessionId, reason]);
      resolver.noteSessionEnd(claudeSessionId, reason);
    },
    noteSessionStart: (claudeSessionId, source, appSessionId) => {
      starts.push([claudeSessionId, source, appSessionId]);
      resolver.noteSessionStart(claudeSessionId, source, appSessionId);
    },
  });
  assert.deepEqual(ends, [[KNOWN, 'clear']]);
  assert.deepEqual(starts, [[AFTER_CLEAR, 'clear', 'app-1']]);
});

test('claude-hooks routes: a question for a session watched only from a subagent view still notifies', async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1', { viewingSubagent: true });
  const notified: string[] = [];
  await withServer(registry, async (url) => {
    const pending = post(`${url}/permission-request`, permissionBody);
    await waitFor(() => client.sent.length > 0 && notified.length > 0);
    assert.equal(client.sent[0].kind, 'permission_request', 'the subagent view still gets the card, for its banner');
    assert.deepEqual(notified, ['app-1']);
    registry.resolvePermission(client.sent[0].requestId, { behavior: 'allow' });
    await pending;
  }, { notifyUnwatched: (sessionId) => notified.push(sessionId) });
});

const waitUntil = async (check: () => boolean, ms = 2000) => {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
};

test('claude-hooks routes: every hook event of a session and every answered or closed permission is reported for its terminal', { timeout: 5000 }, async () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  registry.watchSession(client, 'app-1');
  const events: string[] = [];
  await withServer(registry, async (url) => {
    for (const hook_event_name of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']) {
      await post(`${url}/tool-activity`, { hook_event_name, session_id: 'claude-1', tool_use_id: 't1', tool_name: 'Bash' });
    }
    await waitUntil(() => events.length === 4);
    // An event of a session the app does not know names no terminal.
    await post(`${url}/tool-activity`, { hook_event_name: 'Stop', session_id: 'unknown' });

    const pending = post(`${url}/permission-request`, permissionBody);
    const request = () => client.sent.find((event) => event.kind === 'permission_request');
    await waitUntil(() => Boolean(request()));
    assert.equal(events.length, 4, 'an open request leaves the dialog to its card');
    registry.resolvePermission(request().requestId, { behavior: 'allow' });
    await (await pending).json();
    assert.deepEqual(events, ['app-1', 'app-1', 'app-1', 'app-1', 'app-1']);
  }, { onHookEvent: (sessionId) => events.push(sessionId) });
});
