import assert from 'node:assert/strict';
import test from 'node:test';

import { deriveCacheTimer } from '@/modules/providers/list/claude/claude-cache-timer.js';

const row = (timestamp: string, usage: Record<string, unknown> | undefined, model = 'claude-opus-5', isSidechain = false) => ({
  type: 'assistant',
  isSidechain,
  timestamp,
  message: { role: 'assistant', model, ...(usage ? { usage } : {}) },
});

const fiveMinute = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 500, ephemeral_1h_input_tokens: 0 } };
const oneHour = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 500, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 500 } };
const readOnly = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 };

test('a 5 minute cache write gives a 5 minute lifetime from the last response', () => {
  assert.deepEqual(
    deriveCacheTimer([row('2026-07-10T10:00:00.000Z', fiveMinute), row('2026-07-10T10:01:00.000Z', fiveMinute)]),
    { lastRequestAt: '2026-07-10T10:01:00.000Z', ttlMs: 300_000 },
  );
});

test('a 1 hour cache write gives a 1 hour lifetime', () => {
  assert.deepEqual(
    deriveCacheTimer([row('2026-07-10T10:00:00.000Z', oneHour)]),
    { lastRequestAt: '2026-07-10T10:00:00.000Z', ttlMs: 3_600_000 },
  );
});

test('a read of a cache written for 1 hour keeps the 1 hour lifetime', () => {
  assert.equal(deriveCacheTimer([row('2026-07-10T10:00:00.000Z', oneHour), row('2026-07-10T10:02:00.000Z', readOnly)])?.ttlMs, 3_600_000);
  assert.equal(deriveCacheTimer([row('2026-07-10T10:00:00.000Z', fiveMinute), row('2026-07-10T10:02:00.000Z', readOnly)])?.ttlMs, 300_000);
});

test('synthetic rows, rows without usage and non-assistant rows do not restart the timer', () => {
  const rows = [
    row('2026-07-10T10:00:00.000Z', fiveMinute),
    row('2026-07-10T10:30:00.000Z', fiveMinute, '<synthetic>'),
    row('2026-07-10T10:40:00.000Z', undefined),
    { type: 'user', timestamp: '2026-07-10T10:50:00.000Z', message: { role: 'user', content: 'hi' } },
  ];
  assert.deepEqual(deriveCacheTimer(rows), { lastRequestAt: '2026-07-10T10:00:00.000Z', ttlMs: 300_000 });
});

test("a subagent's sidechain rows do not restart the session's timer", () => {
  const rows = [
    row('2026-07-10T10:00:00.000Z', fiveMinute),
    row('2026-07-10T10:03:00.000Z', fiveMinute, 'claude-opus-5', true),
  ];
  assert.equal(deriveCacheTimer(rows)?.lastRequestAt, '2026-07-10T10:00:00.000Z');
});

test('a session with no response yet has no cache timer', () => {
  assert.equal(deriveCacheTimer([]), null);
});

test('without a 5 minute write the lifetime is the hour Claude Code uses', () => {
  const unsplit = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 500 };
  assert.equal(deriveCacheTimer([row('2026-07-10T10:00:00.000Z', readOnly)])?.ttlMs, 3_600_000);
  assert.equal(deriveCacheTimer([row('2026-07-10T10:00:00.000Z', unsplit)])?.ttlMs, 3_600_000);
  assert.equal(deriveCacheTimer([row('2026-07-10T10:00:00.000Z', fiveMinute), row('2026-07-10T10:01:00.000Z', oneHour), row('2026-07-10T10:02:00.000Z', readOnly)])?.ttlMs, 3_600_000);
});
