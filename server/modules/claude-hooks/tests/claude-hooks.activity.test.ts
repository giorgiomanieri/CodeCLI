import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import express from 'express';

import { connectedClients } from '@/modules/websocket/index.js';
import type { RealtimeClientConnection } from '@/shared/types.js';

import {
  WRITE_ECHO_MS,
  WRITING_QUIET_MS,
  createActivityTracker,
  reduceActivity,
  sessionActivityTracker,
  type ActivityTimers,
  type SessionActivityState,
  type TrackedActivityState,
} from '../claude-hooks.activity.js';
import { createClaudeHooksRegistry } from '../claude-hooks.registry.js';
import { createClaudeHooksActivityRouter, createClaudeHooksRouter } from '../claude-hooks.routes.js';

const state = (activity: SessionActivityState['activity'], extra: Partial<TrackedActivityState> = {}): TrackedActivityState => ({
  activity,
  since: 100,
  ...extra,
});

test('reduceActivity: a prompt starts thinking', () => {
  assert.deepEqual(reduceActivity(state('idle'), { kind: 'prompt' }, 500), { activity: 'thinking', since: 500 });
});

test('reduceActivity: a transcript write during an open turn is writing', () => {
  const next = reduceActivity(state('thinking'), { kind: 'transcript-write' }, 2000);
  assert.equal(next.activity, 'writing');
  assert.equal(next.since, 2000);
});

test('reduceActivity: the transcript write right after a prompt (the user\'s own line) is not writing', () => {
  const thinking = reduceActivity(state('idle'), { kind: 'prompt' }, 5000);
  assert.equal(reduceActivity(thinking, { kind: 'transcript-write' }, 5000 + WRITE_ECHO_MS - 1), thinking);
  assert.equal(reduceActivity(thinking, { kind: 'transcript-write' }, 5000 + WRITE_ECHO_MS).activity, 'writing');
});

test('reduceActivity: a transcript write with no open turn, or during a tool or a question, changes nothing', () => {
  for (const activity of ['idle', 'tool', 'waiting'] as const) {
    const prev = state(activity);
    assert.equal(reduceActivity(prev, { kind: 'transcript-write' }, 500), prev, activity);
  }
});

test('reduceActivity: writing goes back to thinking after 3 s without writes, not before', () => {
  const writing = reduceActivity(state('thinking'), { kind: 'transcript-write' }, 2000);
  const stillWriting = reduceActivity(writing, { kind: 'tick' }, 2000 + WRITING_QUIET_MS - 1);
  assert.equal(stillWriting.activity, 'writing');
  const another = reduceActivity(stillWriting, { kind: 'transcript-write' }, 3500);
  assert.equal(reduceActivity(another, { kind: 'tick' }, 3500 + WRITING_QUIET_MS - 1).activity, 'writing');
  const quiet = reduceActivity(another, { kind: 'tick' }, 3500 + WRITING_QUIET_MS);
  assert.deepEqual(quiet, { activity: 'thinking', since: 3500 + WRITING_QUIET_MS });
});

test('reduceActivity: a tool start is tool with its name, its end is thinking', () => {
  const tool = reduceActivity(state('thinking'), { kind: 'tool-start', toolName: 'Bash' }, 500);
  assert.deepEqual(tool, { activity: 'tool', toolName: 'Bash', since: 500 });
  assert.deepEqual(reduceActivity(tool, { kind: 'tool-end' }, 900), { activity: 'thinking', since: 900 });
});

test('reduceActivity: a permission request or a notification mid-turn is waiting', () => {
  for (const kind of ['permission-open', 'notification'] as const) {
    assert.equal(reduceActivity(state('tool', { toolName: 'Bash' }), { kind }, 500).activity, 'waiting', kind);
    assert.equal(reduceActivity(state('thinking'), { kind }, 500).activity, 'waiting', kind);
  }
});

test('reduceActivity: a notification with no turn open (idle prompt) stays idle', () => {
  assert.equal(reduceActivity(state('idle'), { kind: 'notification' }, 500).activity, 'idle');
});

test('reduceActivity: the permission closing goes back to the state before', () => {
  const tool = state('tool', { toolName: 'Edit' });
  const waiting = reduceActivity(tool, { kind: 'permission-open' }, 500);
  const back = reduceActivity(waiting, { kind: 'permission-closed' }, 900);
  assert.equal(back.activity, 'tool');
  assert.equal(back.toolName, 'Edit');
  assert.equal(reduceActivity(state('thinking'), { kind: 'permission-closed' }, 900).activity, 'thinking');
});

test('reduceActivity: an open question waits through the work of subagents, and until the last one is answered', () => {
  let now = 500;
  const steps = ['permission-open', 'permission-open', 'tool-start', 'tool-end', 'permission-closed'] as const;
  let current = state('thinking');
  for (const kind of steps) {
    current = reduceActivity(current, kind === 'tool-start' ? { kind, toolName: 'Read' } : { kind }, now += 100);
    assert.equal(current.activity, 'waiting', kind);
  }
  assert.equal(reduceActivity(current, { kind: 'permission-closed' }, 2000).activity, 'thinking');
  assert.equal(reduceActivity(current, { kind: 'stop' }, 2000).activity, 'idle');
});

test('reduceActivity: a question left to the terminal waits until the next tool event', () => {
  const open = reduceActivity(state('thinking'), { kind: 'permission-open' }, 600);
  const deferred = reduceActivity(open, { kind: 'permission-deferred' }, 700);
  assert.equal(deferred.activity, 'waiting');
  assert.equal(reduceActivity(deferred, { kind: 'tool-end' }, 800).activity, 'thinking');
});

test('reduceActivity: stop and session end are idle', () => {
  for (const kind of ['stop', 'session-end'] as const) {
    assert.equal(reduceActivity(state('waiting'), { kind }, 500).activity, 'idle', kind);
    assert.equal(reduceActivity(state('tool'), { kind }, 500).activity, 'idle', kind);
  }
});

function fakeTimers() {
  let now = 1000;
  let nextId = 1;
  const pending = new Map<number, { at: number; callback: () => void }>();
  const timers: ActivityTimers = {
    now: () => now,
    setTimeout: (callback, ms) => {
      const id = nextId++;
      pending.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout: (handle) => { pending.delete(handle as number); },
  };
  return {
    timers,
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        now = due[1].at;
        due[1].callback();
      }
      now = end;
    },
  };
}

test('activity tracker: a writing session returns to thinking by itself after the quiet period', () => {
  const clock = fakeTimers();
  const sent: any[] = [];
  const tracker = createActivityTracker({ broadcast: (p) => sent.push(JSON.parse(p)), timers: clock.timers });
  tracker.prompt('s1');
  tracker.transcriptWritten('s1');
  assert.equal(tracker.snapshot().s1.activity, 'thinking', 'the prompt\'s own transcript line is ignored');
  clock.advance(WRITE_ECHO_MS);
  tracker.transcriptWritten('s1');
  assert.equal(tracker.snapshot().s1.activity, 'writing');
  clock.advance(2000);
  tracker.transcriptWritten('s1');
  clock.advance(2999);
  assert.equal(tracker.snapshot().s1.activity, 'writing', 'the second write restarted the quiet period');
  clock.advance(1);
  assert.equal(tracker.snapshot().s1.activity, 'thinking');
  assert.deepEqual(sent.map((m) => m.activity), ['thinking', 'writing', 'thinking']);
});

test('activity tracker: parallel tools keep the session in tool until the last one ends; stop clears it', () => {
  const clock = fakeTimers();
  const sent: any[] = [];
  const tracker = createActivityTracker({ broadcast: (p) => sent.push(JSON.parse(p)), timers: clock.timers });
  tracker.prompt('s1');
  tracker.toolStarted('s1', 'a', 'Read');
  tracker.toolStarted('s1', 'b', 'Bash');
  tracker.toolFinished('s1', 'b');
  assert.equal(tracker.snapshot().s1.toolName, 'Read');
  tracker.toolFinished('s1', 'a');
  assert.equal(tracker.snapshot().s1.activity, 'thinking');
  tracker.stopped('s1');
  assert.deepEqual(tracker.snapshot(), {});
  assert.equal(sent.at(-1).activity, 'idle');
  assert.equal(sent.at(-1).kind, 'session_activity');
  assert.equal(sent.at(-1).sessionId, 's1');
});

test('activity tracker: isBusy while a turn is open, and while a subagent it started still runs after Stop', () => {
  const clock = fakeTimers();
  const tracker = createActivityTracker({ broadcast: () => {}, timers: clock.timers });
  assert.equal(tracker.isBusy('s1'), false);

  tracker.prompt('s1');
  assert.equal(tracker.isBusy('s1'), true, 'a prompt with no Stop yet');
  tracker.toolStarted('s1', 'agent-1', 'Task');
  tracker.toolStarted('s1', 'agent-2', 'Agent');
  tracker.stopped('s1');
  assert.equal(tracker.isBusy('s1'), true, 'two subagents still run after the main turn stopped');
  tracker.toolFinished('s1', 'agent-1');
  assert.equal(tracker.isBusy('s1'), true);
  tracker.toolFinished('s1', 'agent-2');
  assert.equal(tracker.isBusy('s1'), false);

  tracker.toolStarted('s1', 'agent-3', 'Task');
  tracker.sessionEnded('s1');
  assert.equal(tracker.isBusy('s1'), false, 'the session ended: nothing of it runs any more');
});

test('activityBroadcastToAllClients: every connected client gets session_activity, watching the session or not', () => {
  const received: Array<{ name: string; data: any }> = [];
  const makeClient = (name: string, readyState = 1) => ({
    readyState,
    send: (data: string) => received.push({ name, data: JSON.parse(data) }),
  }) as unknown as RealtimeClientConnection;
  const a = makeClient('a');
  const b = makeClient('b');
  const closed = makeClient('closed', 3);
  connectedClients.add(a);
  connectedClients.add(b);
  connectedClients.add(closed);
  try {
    sessionActivityTracker.prompt('broadcast-session');
    sessionActivityTracker.toolStarted('broadcast-session', 't1', 'Bash');
  } finally {
    sessionActivityTracker.sessionEnded('broadcast-session');
    connectedClients.delete(a);
    connectedClients.delete(b);
    connectedClients.delete(closed);
  }
  const forTool = received.filter((r) => r.data.activity === 'tool');
  assert.deepEqual(forTool.map((r) => r.name).sort(), ['a', 'b']);
  assert.equal(forTool[0].data.kind, 'session_activity');
  assert.equal(forTool[0].data.sessionId, 'broadcast-session');
  assert.equal(forTool[0].data.toolName, 'Bash');
  assert.equal(typeof forTool[0].data.since, 'number');
  assert.ok(received.every((r) => r.name !== 'closed'));
});

const TOKEN = 'a'.repeat(64);

async function withHooksServer(run: (base: string, tracker: ReturnType<typeof createActivityTracker>) => Promise<void>) {
  const tracker = createActivityTracker({ broadcast: () => {} });
  const app = express();
  app.use(express.json());
  app.use('/api/claude-hooks/activity', createClaudeHooksActivityRouter(tracker));
  app.use('/api/claude-hooks', createClaudeHooksRouter({
    getToken: () => TOKEN,
    registry: createClaudeHooksRegistry(),
    resolveAppSessionId: (id) => (id === 'claude-1' ? 'app-1' : null),
    activity: tracker,
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}/api/claude-hooks`, tracker);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
}

const hook = (base: string, route: string, body: unknown) => fetch(`${base}/${route}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-cloudcli-hook-token': TOKEN },
  body: JSON.stringify(body),
});

test('hook routes drive the activity, with no one watching, and GET /activity hydrates it', async () => {
  await withHooksServer(async (base, tracker) => {
    await hook(base, 'tool-activity', { hook_event_name: 'UserPromptSubmit', session_id: 'claude-1' });
    assert.equal(tracker.snapshot()['app-1'].activity, 'thinking');
    await hook(base, 'tool-activity', { hook_event_name: 'PreToolUse', session_id: 'claude-1', tool_name: 'Bash', tool_use_id: 'u1' });
    assert.equal(tracker.snapshot()['app-1'].toolName, 'Bash');

    // No watcher: the request is held for the next one, and the agent is waiting.
    const held = new AbortController();
    const permission = fetch(`${base}/permission-request`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cloudcli-hook-token': TOKEN },
      body: JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 'claude-1', tool_name: 'Bash', tool_input: {} }),
      signal: held.signal,
    }).catch(() => null);
    while (tracker.snapshot()['app-1']?.activity !== 'waiting') await new Promise((r) => setTimeout(r, 10));
    const hydrated = await (await fetch(`${base}/activity`)).json() as Record<string, SessionActivityState>;
    assert.equal(hydrated['app-1'].activity, 'waiting');
    // Answered in the terminal: the hook is ended.
    held.abort();
    await permission;

    await hook(base, 'tool-activity', { hook_event_name: 'PostToolUse', session_id: 'claude-1', tool_name: 'Bash', tool_use_id: 'u1' });
    assert.equal(tracker.snapshot()['app-1'].activity, 'thinking');
    await hook(base, 'tool-activity', { hook_event_name: 'Stop', session_id: 'claude-1' });
    assert.deepEqual(await (await fetch(`${base}/activity`)).json(), {});
    // Unknown Claude session: ignored.
    await hook(base, 'tool-activity', { hook_event_name: 'UserPromptSubmit', session_id: 'nobody' });
    assert.deepEqual(tracker.snapshot(), {});
  });
});
