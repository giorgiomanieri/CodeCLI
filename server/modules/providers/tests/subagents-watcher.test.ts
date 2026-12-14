import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  closeSubagentsWatcher,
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
