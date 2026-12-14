import assert from 'node:assert/strict';
import test from 'node:test';

import { createClaudeHooksRegistry, type WatcherClient } from '../claude-hooks.registry.js';

function fakeClient(): WatcherClient & { sent: unknown[] } {
  const sent: unknown[] = [];
  return { sent, readyState: 1, send(data: string) { sent.push(JSON.parse(data)); } };
}

test('claude-hooks registry: a resolved permission settles its promise with that decision', async () => {
  const registry = createClaudeHooksRegistry();
  const { requestId, decision } = registry.openPermission({ sessionId: 's1', toolName: 'Bash', input: { command: 'ls' } });
  assert.equal(registry.resolvePermission(requestId, { behavior: 'allow' }), true);
  assert.deepEqual(await decision, { behavior: 'allow' });
});

test('claude-hooks registry: a second resolve is refused and does not change the outcome', async () => {
  const registry = createClaudeHooksRegistry();
  const { requestId, decision } = registry.openPermission({ sessionId: 's1', toolName: 'Bash', input: {} });
  registry.resolvePermission(requestId, { behavior: 'deny', message: 'no' });
  assert.equal(registry.resolvePermission(requestId, { behavior: 'allow' }), false);
  assert.deepEqual(await decision, { behavior: 'deny', message: 'no' });
});

test('claude-hooks registry: cancel settles with null', async () => {
  const registry = createClaudeHooksRegistry();
  const { requestId, decision } = registry.openPermission({ sessionId: 's1', toolName: 'Bash', input: {} });
  registry.cancelPermission(requestId);
  assert.equal(await decision, null);
  assert.equal(registry.resolvePermission(requestId, { behavior: 'allow' }), false);
});

test('claude-hooks registry: hasWatcher follows watchSession and removeClient', () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  assert.equal(registry.hasWatcher('s1'), false);
  registry.watchSession(client, 's1');
  assert.equal(registry.hasWatcher('s1'), true);
  registry.watchSession(client, 's2');
  assert.equal(registry.hasWatcher('s1'), false);
  assert.equal(registry.hasWatcher('s2'), true);
  registry.watchSession(client, null);
  assert.equal(registry.hasWatcher('s2'), false);
  registry.watchSession(client, 's3');
  registry.removeClient(client);
  assert.equal(registry.hasWatcher('s3'), false);
});

test('claude-hooks registry: sendToWatchers reaches only the clients on that session', () => {
  const registry = createClaudeHooksRegistry();
  const a = fakeClient();
  const b = fakeClient();
  registry.watchSession(a, 's1');
  registry.watchSession(b, 's2');
  registry.sendToWatchers('s1', { kind: 'terminal_attention' });
  assert.deepEqual(a.sent, [{ kind: 'terminal_attention' }]);
  assert.deepEqual(b.sent, []);
});

test('claude-hooks registry: isHookRequest and getRequestSession know the ids it opened', () => {
  const registry = createClaudeHooksRegistry();
  const { requestId } = registry.openPermission({ sessionId: 's9', toolName: 'Write', input: {} });
  assert.equal(requestId.startsWith('hook_'), true);
  assert.equal(registry.isHookRequest(requestId), true);
  assert.equal(registry.isHookRequest('perm_123'), false);
  assert.equal(registry.getRequestSession(requestId), 's9');
});

async function settledWithin<T>(promise: Promise<T>, ms = 50): Promise<{ value: T } | 'pending'> {
  return Promise.race([
    promise.then((value) => ({ value })),
    new Promise<'pending'>((r) => setTimeout(() => r('pending'), ms)),
  ]);
}

test('claude-hooks registry: the last watcher leaving (null, other session, removeClient) keeps its open requests pending', async () => {
  const leave: Array<(registry: ReturnType<typeof createClaudeHooksRegistry>, client: WatcherClient) => void> = [
    (registry, client) => registry.watchSession(client, null),
    (registry, client) => registry.watchSession(client, 'other'),
    (registry, client) => registry.removeClient(client),
  ];
  for (const go of leave) {
    const registry = createClaudeHooksRegistry();
    const client = fakeClient();
    registry.watchSession(client, 's1');
    const { requestId, decision } = registry.openPermission({ sessionId: 's1', toolName: 'Bash', input: {} });
    go(registry, client);
    // A phone that sleeps or a switch to another session must not drop the
    // question: it waits for the next watcher until the hook's own timeout.
    assert.equal(await settledWithin(decision), 'pending');
    assert.equal(registry.isHookRequest(requestId), true);
    const back = fakeClient();
    registry.watchSession(back, 's1');
    assert.equal((back.sent[0] as { requestId?: string }).requestId, requestId);
  }
});

test('claude-hooks registry: a request stays open while another client still watches its session', async () => {
  const registry = createClaudeHooksRegistry();
  const a = fakeClient();
  const b = fakeClient();
  registry.watchSession(a, 's1');
  registry.watchSession(b, 's1');
  const { requestId, decision } = registry.openPermission({ sessionId: 's1', toolName: 'Bash', input: {} });
  registry.removeClient(a);
  assert.equal(await settledWithin(decision), 'pending');
  assert.equal(registry.isHookRequest(requestId), true);
});

test('claude-hooks registry: a client that starts watching a session gets its open requests again', () => {
  const registry = createClaudeHooksRegistry();
  const a = fakeClient();
  registry.watchSession(a, 's1');
  const { requestId } = registry.openPermission({ sessionId: 's1', toolName: 'Bash', input: { command: 'ls' } });
  registry.openPermission({ sessionId: 's2', toolName: 'Write', input: {} });
  const b = fakeClient();
  registry.watchSession(b, 's1');
  assert.deepEqual(b.sent, [{
    kind: 'permission_request',
    sessionId: 's1',
    requestId,
    toolName: 'Bash',
    input: { command: 'ls' },
    context: { source: 'terminal-hook' },
  }]);
  // Re-watching the same session does not send it twice.
  registry.watchSession(b, 's1');
  assert.equal(b.sent.length, 1);
});
