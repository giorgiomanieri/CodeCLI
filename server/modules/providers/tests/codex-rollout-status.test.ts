import assert from 'node:assert/strict';
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readCodexRolloutStatus } from '@/modules/providers/services/session-model.service.js';

/** A Codex session run outside CodeCLI is told working, waiting or free from its rollout. */

const event = (type: string, extra: object = {}, timestamp = '2026-12-19T00:00:00.000Z') =>
  JSON.stringify({ timestamp, type: 'event_msg', payload: { type, ...extra } });

const withRollout = async (lines: string[], run: (rolloutPath: string) => Promise<void>) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'codex-status-'));
  try {
    const rolloutPath = path.join(directory, 'rollout.jsonl');
    await writeFile(rolloutPath, `${lines.join('\n')}\n`);
    await run(rolloutPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

test('a turn started and not finished is busy, from when it started', async () => {
  await withRollout([
    event('task_complete', { last_agent_message: 'Fatto.' }),
    event('task_started', {}, '2026-12-19T00:05:00.000Z'),
    event('token_count'),
    JSON.stringify({ type: 'response_item', payload: { type: 'reasoning' } }),
  ], async (rolloutPath) => {
    const status = await readCodexRolloutStatus(rolloutPath);
    assert.equal(status.busy, true);
    assert.equal(status.startedAt, Date.parse('2026-12-19T00:05:00.000Z'));
  });
});

test('a finished turn is free, and waits when its last message asks', async () => {
  await withRollout([event('task_started'), event('task_complete', { last_agent_message: 'Fatto.\n\nProcedo con il rilascio?' })], async (rolloutPath) => {
    assert.deepEqual(await readCodexRolloutStatus(rolloutPath), { busy: false, startedAt: null, asksUser: true });
  });
  await withRollout([event('task_started'), event('task_complete', { last_agent_message: 'Fatto: vedi `a?b` e https://x.org/?q=1' })], async (rolloutPath) => {
    assert.deepEqual(await readCodexRolloutStatus(rolloutPath), { busy: false, startedAt: null, asksUser: false });
  });
});

test('an aborted turn is free, and a turn silent for long is taken as over', async () => {
  await withRollout([event('task_started'), event('turn_aborted')], async (rolloutPath) => {
    assert.equal((await readCodexRolloutStatus(rolloutPath)).busy, false);
  });
  await withRollout([event('task_started')], async (rolloutPath) => {
    const old = new Date(Date.now() - 20 * 60 * 1000);
    await utimes(rolloutPath, old, old);
    assert.equal((await readCodexRolloutStatus(rolloutPath)).busy, false);
  });
});

test('the time of the newest row counts, since Windows keeps an open file\'s old mtime', async () => {
  const recent = new Date(Date.now() - 60 * 1000).toISOString();
  await withRollout([event('task_started', {}, recent), event('token_count', {}, recent)], async (rolloutPath) => {
    const old = new Date(Date.now() - 40 * 60 * 1000);
    await utimes(rolloutPath, old, old);
    assert.equal((await readCodexRolloutStatus(rolloutPath)).busy, true);
  });
});

test('no rollout reads as free', async () => {
  assert.equal((await readCodexRolloutStatus(null)).busy, false);
  assert.equal((await readCodexRolloutStatus(path.join(os.tmpdir(), 'no-such-rollout.jsonl'))).busy, false);
});
