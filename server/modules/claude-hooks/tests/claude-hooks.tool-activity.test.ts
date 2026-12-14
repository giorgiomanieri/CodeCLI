import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { createClaudeHooksRegistry, type WatcherClient } from '../claude-hooks.registry.js';
import { createClaudeHooksRouter } from '../claude-hooks.routes.js';
import { createToolActivityTracker, formatToolStatus, type ToolActivityTimers } from '../claude-hooks.tool-activity.js';

/** Manual clock: tick(ms) advances time and fires every live interval once per period passed. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const live = new Map<number, { callback: () => void; ms: number; due: number }>();
  const timers: ToolActivityTimers = {
    now: () => now,
    setInterval(callback, ms) {
      const id = nextId++;
      live.set(id, { callback, ms, due: now + ms });
      return id;
    },
    clearInterval(handle) {
      live.delete(handle as number);
    },
  };
  return {
    timers,
    live,
    tick(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...live.values()].sort((a, b) => a.due - b.due)[0];
        if (!next || next.due > end) break;
        now = next.due;
        next.due += next.ms;
        next.callback();
      }
      now = end;
    },
  };
}

function fakeClient(): WatcherClient & { sent: any[] } {
  const sent: any[] = [];
  return { sent, readyState: 1, send(data: string) { sent.push(JSON.parse(data)); } };
}

const texts = (frames: any[]) => frames.map((frame) => frame.text);

test('tool activity: formatToolStatus shows the name alone in the first second, then whole seconds', () => {
  assert.equal(formatToolStatus('Bash', 0), 'Bash');
  assert.equal(formatToolStatus('Bash', 999), 'Bash');
  assert.equal(formatToolStatus('Bash', 12_400), 'Bash');
});

test('tool activity: a tool shows its name, counts every second and clears when it ends', () => {
  const clock = fakeTimers();
  const sent: any[] = [];
  const tracker = createToolActivityTracker({ send: (_sid, payload) => sent.push(payload), timers: clock.timers });

  tracker.toolStarted('s1', 'toolu_1', 'Bash');
  assert.deepEqual(sent[0], {
    kind: 'status', sessionId: 's1', provider: 'claude', text: 'Bash', canInterrupt: false, context: { source: 'terminal-hook' },
  });
  clock.tick(3000);
  assert.deepEqual(texts(sent), ['Bash', 'Bash', 'Bash', 'Bash']);

  tracker.toolFinished('s1', 'toolu_1');
  assert.equal(sent.at(-1).text, '');
  assert.equal(tracker.hasTicker('s1'), false);
  assert.equal(clock.live.size, 0, 'no interval left alive');
  const count = sent.length;
  clock.tick(5000);
  assert.equal(sent.length, count, 'nothing more is sent once the tool ended');
});

test('tool activity: with tools in parallel the last one still open is shown, one ticker per session', () => {
  const clock = fakeTimers();
  const sent: any[] = [];
  const tracker = createToolActivityTracker({ send: (_sid, payload) => sent.push(payload), timers: clock.timers });

  tracker.toolStarted('s1', 'a', 'Read');
  clock.tick(1000);
  tracker.toolStarted('s1', 'b', 'Grep');
  assert.equal(clock.live.size, 1);
  assert.equal(sent.at(-1).text, 'Grep');
  clock.tick(2000);
  assert.equal(sent.at(-1).text, 'Grep');

  tracker.toolFinished('s1', 'b');
  assert.equal(sent.at(-1).text, 'Read', 'back to the one still open');
  assert.equal(clock.live.size, 1);
  tracker.toolFinished('s1', 'a');
  assert.equal(sent.at(-1).text, '');
  assert.equal(clock.live.size, 0);
});

test('tool activity: a PostToolUse that overtakes its PreToolUse leaves nothing running', () => {
  const clock = fakeTimers();
  const sent: any[] = [];
  const tracker = createToolActivityTracker({ send: (_sid, payload) => sent.push(payload), timers: clock.timers });

  tracker.toolFinished('s1', 'late');
  tracker.toolStarted('s1', 'late', 'Read');
  assert.equal(tracker.openToolCount('s1'), 0);
  assert.equal(clock.live.size, 0);
  assert.equal(sent.length, 0);
});

test('tool activity: endSession stops the ticker, clears the line once and forgets the session', () => {
  const clock = fakeTimers();
  const sent: any[] = [];
  const tracker = createToolActivityTracker({ send: (_sid, payload) => sent.push(payload), timers: clock.timers });

  tracker.toolStarted('s1', 'a', 'Bash');
  tracker.toolStarted('s2', 'b', 'Edit');
  tracker.endSession('s1');
  assert.deepEqual(sent.at(-1), { ...sent[0], text: '' });
  assert.equal(tracker.hasTicker('s1'), false);
  assert.equal(tracker.hasTicker('s2'), true, 'another session keeps its own');
  const count = sent.length;
  tracker.endSession('s1');
  assert.equal(sent.length, count, 'a second end sends nothing');
  tracker.endSession('s2', { notify: false });
  assert.equal(sent.length, count);
  assert.equal(clock.live.size, 0);
});

test('tool activity registry: only watched sessions are tracked, and the last watcher leaving stops the ticker', () => {
  const clock = fakeTimers();
  const registry = createClaudeHooksRegistry({ timers: clock.timers });
  registry.toolStarted('s1', 'a', 'Bash');
  assert.equal(clock.live.size, 0, 'no watcher, no ticker');

  const first = fakeClient();
  const second = fakeClient();
  registry.watchSession(first, 's1');
  registry.watchSession(second, 's1');
  registry.toolStarted('s1', 'a', 'Bash');
  clock.tick(1000);
  assert.deepEqual(texts(first.sent), ['Bash', 'Bash']);
  assert.deepEqual(texts(second.sent), ['Bash', 'Bash']);

  registry.removeClient(first);
  assert.equal(registry.hasToolTicker('s1'), true, 'one watcher is left');
  registry.watchSession(second, null);
  assert.equal(registry.hasToolTicker('s1'), false);
  assert.equal(clock.live.size, 0);
});

test('tool activity registry: Stop and the terminal exit clear the line for the watchers', () => {
  const clock = fakeTimers();
  const registry = createClaudeHooksRegistry({ timers: clock.timers });
  const client = fakeClient();
  registry.watchSession(client, 's1');
  registry.toolStarted('s1', 'a', 'Agent');
  registry.endToolActivity('s1');
  assert.deepEqual(texts(client.sent), ['Agent', '']);
  assert.equal(clock.live.size, 0);
});

test('tool activity route: answers 204 at once and drives the status line of the watched session', async () => {
  const clock = fakeTimers();
  const registry = createClaudeHooksRegistry({ timers: clock.timers });
  const client = fakeClient();
  registry.watchSession(client, 'app-1');

  const app = express();
  app.use(express.json());
  app.use('/api/claude-hooks', createClaudeHooksRouter({
    getToken: () => 'a'.repeat(64),
    registry,
    resolveAppSessionId: (id) => (id === 'claude-1' ? 'app-1' : null),
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  const send = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/claude-hooks/tool-activity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cloudcli-hook-token': 'a'.repeat(64) },
    body: JSON.stringify(body),
  });
  try {
    const pre = await send({ hook_event_name: 'PreToolUse', session_id: 'claude-1', tool_name: 'Bash', tool_use_id: 't1' });
    assert.equal(pre.status, 204);
    assert.equal(await pre.text(), '');
    clock.tick(2000);
    assert.equal((await send({ hook_event_name: 'PostToolUseFailure', session_id: 'claude-1', tool_use_id: 't1' })).status, 204);
    assert.equal((await send({ hook_event_name: 'PreToolUse', session_id: 'unknown', tool_name: 'Bash', tool_use_id: 't2' })).status, 204);
    assert.deepEqual(texts(client.sent), ['Bash', 'Bash', 'Bash', '']);
    assert.equal(clock.live.size, 0);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
