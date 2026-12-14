import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  closeSubagentsWatcher,
  findRecentSubagentDirs,
  hasRecentSubagentWrite,
  initializeSubagentsWatcher,
} from '@/modules/providers/services/subagents-watcher.service.js';

const PROVIDER_SESSION_ID = 'aaaaaaaa-1111-2222-3333-444444444444';
const POLL_MS = 50;

type Event = Record<string, unknown>;

async function withWatcher(
  throttleMs: number,
  run: (ctx: { root: string; events: Event[]; subagentsDir: string }) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'subagents-watcher-'));
  const subagentsDir = path.join(root, 'encoded-project', PROVIDER_SESSION_ID, 'subagents');
  await mkdir(subagentsDir, { recursive: true });
  // The session's own transcript, written just now: a recent session.
  await writeFile(path.join(root, 'encoded-project', `${PROVIDER_SESSION_ID}.jsonl`), '{}\n');
  const events: Event[] = [];
  await initializeSubagentsWatcher(root, {
    broadcast: (payload) => events.push(JSON.parse(payload)),
    resolveSessionId: (id) => (id === PROVIDER_SESSION_ID ? 'app-session-1' : undefined),
    throttleMs,
    pollIntervalMs: POLL_MS,
  });
  await sleep(300);
  try {
    await run({ root, events, subagentsDir });
  } finally {
    await closeSubagentsWatcher();
    await rm(root, { recursive: true, force: true });
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('emitsOnNewSubagentFile', async () => {
  await withWatcher(1_000, async ({ events, subagentsDir }) => {
    await writeFile(path.join(subagentsDir, 'agent-abc123.jsonl'), '{}\n');
    await sleep(600);
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, 'subagents_updated');
    assert.equal(events[0].providerSessionId, PROVIDER_SESSION_ID);
    assert.equal(events[0].sessionId, 'app-session-1');
    assert.equal(events[0].agentId, 'abc123');
    assert.equal(Number.isNaN(Date.parse(String(events[0].lastActivityAt))), false);
  });
});

test('throttlesRepeatedWrites', async () => {
  await withWatcher(800, async ({ events, subagentsDir }) => {
    const file = path.join(subagentsDir, 'agent-abc123.jsonl');
    await writeFile(file, '{}\n');
    await sleep(200);
    for (let i = 0; i < 4; i += 1) {
      await appendFile(file, '{}\n');
      await sleep(120);
    }
    // Inside the window: only the first event, plus at most the trailing one still pending.
    assert.equal(events.length, 1);
    await sleep(900);
    assert.equal(events.length, 2, 'one trailing event carries the last write');
    assert.ok(events.every((event) => event.agentId === 'abc123'));
  });
});

test('ignoresNonAgentFiles', async () => {
  await withWatcher(50, async ({ events, root, subagentsDir }) => {
    await writeFile(path.join(subagentsDir, 'notes.jsonl'), '{}\n');
    await writeFile(path.join(subagentsDir, 'agent-abc.meta.json'), '{}');
    await writeFile(path.join(root, 'encoded-project', `${PROVIDER_SESSION_ID}.jsonl`), '{}\n');
    await sleep(600);
    assert.deepEqual(events, []);
  });
});

const OLD_SESSION_ID = 'bbbbbbbb-1111-2222-3333-444444444444';
const NEW_SESSION_ID = 'cccccccc-1111-2222-3333-444444444444';
const DAY_MS = 24 * 60 * 60 * 1000;

async function writeSession(root: string, sessionId: string, ageMs = 0): Promise<string> {
  const transcript = path.join(root, 'encoded-project', `${sessionId}.jsonl`);
  await mkdir(path.dirname(transcript), { recursive: true });
  await writeFile(transcript, '{}\n');
  if (ageMs > 0) {
    const when = new Date(Date.now() - ageMs);
    await utimes(transcript, when, when);
  }
  const subagentsDir = path.join(root, 'encoded-project', sessionId, 'subagents');
  await mkdir(subagentsDir, { recursive: true });
  return subagentsDir;
}

test('findRecentSubagentDirs keeps the most recent sessions only, newest first', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'subagents-recent-'));
  try {
    await writeSession(root, PROVIDER_SESSION_ID, 1000);
    await writeSession(root, NEW_SESSION_ID);
    await writeSession(root, OLD_SESSION_ID, 3 * DAY_MS);
    const dirs = await findRecentSubagentDirs(root, { maxAgeMs: DAY_MS, maxSessions: 10 });
    assert.deepEqual(dirs, [
      path.join(root, 'encoded-project', NEW_SESSION_ID, 'subagents'),
      path.join(root, 'encoded-project', PROVIDER_SESSION_ID, 'subagents'),
    ]);
    assert.deepEqual(await findRecentSubagentDirs(root, { maxAgeMs: DAY_MS, maxSessions: 1 }), [
      path.join(root, 'encoded-project', NEW_SESSION_ID, 'subagents'),
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a session not written to for long is not watched', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'subagents-old-'));
  const oldDir = await writeSession(root, OLD_SESSION_ID, 3 * DAY_MS);
  const events: Event[] = [];
  await initializeSubagentsWatcher(root, {
    broadcast: (payload) => events.push(JSON.parse(payload)),
    resolveSessionId: () => undefined,
    throttleMs: 50,
    pollIntervalMs: POLL_MS,
    recentSessionMaxAgeMs: DAY_MS,
  });
  try {
    await sleep(300);
    await writeFile(path.join(oldDir, 'agent-old.jsonl'), '{}\n');
    await sleep(600);
    assert.deepEqual(events, []);
  } finally {
    await closeSubagentsWatcher();
    await rm(root, { recursive: true, force: true });
  }
});

test('a session that becomes active is watched from the next rescan', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'subagents-rescan-'));
  const events: Event[] = [];
  await initializeSubagentsWatcher(root, {
    broadcast: (payload) => events.push(JSON.parse(payload)),
    resolveSessionId: () => undefined,
    throttleMs: 50,
    pollIntervalMs: POLL_MS,
    rescanIntervalMs: 100,
  });
  try {
    const newDir = await writeSession(root, NEW_SESSION_ID);
    await sleep(500);
    await writeFile(path.join(newDir, 'agent-fresh.jsonl'), '{}\n');
    await sleep(600);
    assert.equal(events.length, 1);
    assert.equal(events[0].agentId, 'fresh');
    assert.equal(events[0].providerSessionId, NEW_SESSION_ID);
  } finally {
    await closeSubagentsWatcher();
    await rm(root, { recursive: true, force: true });
  }
});

test('the first subagent of a recent session, which creates its folder, is reported', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'subagents-first-'));
  await mkdir(path.join(root, 'encoded-project'), { recursive: true });
  await writeFile(path.join(root, 'encoded-project', `${NEW_SESSION_ID}.jsonl`), '{}\n');
  const events: Event[] = [];
  await initializeSubagentsWatcher(root, {
    broadcast: (payload) => events.push(JSON.parse(payload)),
    resolveSessionId: () => undefined,
    throttleMs: 50,
    pollIntervalMs: POLL_MS,
  });
  try {
    await sleep(300);
    const dir = path.join(root, 'encoded-project', NEW_SESSION_ID, 'subagents');
    await mkdir(dir, { recursive: true });
    await sleep(300);
    await writeFile(path.join(dir, 'agent-first.jsonl'), '{}\n');
    await sleep(800);
    assert.equal(events.length, 1);
    assert.equal(events[0].agentId, 'first');
  } finally {
    await closeSubagentsWatcher();
    await rm(root, { recursive: true, force: true });
  }
});

test('hasRecentSubagentWrite sees a subagent transcript of that session written in the last two minutes', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'subagents-busy-'));
  try {
    const dir = path.join(root, 'proj', 'session-1', 'subagents');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'agent-a.jsonl');
    await writeFile(file, '{}\n');
    const now = Date.now();
    assert.equal(hasRecentSubagentWrite(root, 'session-1', { withinMs: 120_000, now }), true);
    assert.equal(hasRecentSubagentWrite(root, 'other-session', { withinMs: 120_000, now }), false);
    const old = new Date(now - 5 * 60_000);
    await utimes(file, old, old);
    assert.equal(hasRecentSubagentWrite(root, 'session-1', { withinMs: 120_000, now }), false);
    assert.equal(hasRecentSubagentWrite(path.join(root, 'missing'), 'session-1', { withinMs: 120_000, now }), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
