import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readSessionCacheFromTranscriptTail, readSessionModelFromTranscriptTail, readSessionTranscriptTail } from '@/modules/providers/services/session-model.service.js';

const assistant = (model: string) => JSON.stringify({ message: { role: 'assistant', model, content: [] } });

async function withTranscript(run: (file: string) => Promise<void>) {
  const directory = await mkdtemp(path.join(tmpdir(), 'session-model-'));
  try {
    await run(path.join(directory, 'session.jsonl'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test('reads the model of the last assistant row, ignoring synthetic ones', async () => {
  await withTranscript(async (file) => {
    await writeFile(file, [assistant('claude-opus-5-5'), assistant('<synthetic>')].join('\n') + '\n');
    assert.equal(await readSessionModelFromTranscriptTail(file), 'claude-opus-5-5');
  });
});

test('reads only the last 64 KB: an old model is out of reach, a long file still answers', async () => {
  await withTranscript(async (file) => {
    const filler = JSON.stringify({ message: { role: 'user', content: 'x'.repeat(1000) } });
    const rows = [assistant('claude-haiku-5-5'), ...Array.from({ length: 100 }, () => filler)];
    await writeFile(file, rows.join('\n') + '\n');
    assert.equal(await readSessionModelFromTranscriptTail(file), null, 'the only assistant row is before the tail');

    await appendFile(file, assistant('claude-sonnet-5-5') + '\n');
    const later = new Date(Date.now() + 5000);
    await utimes(file, later, later);
    assert.equal(await readSessionModelFromTranscriptTail(file), 'claude-sonnet-5-5');
  });
});

test('answers from the cache until the file changes', async () => {
  await withTranscript(async (file) => {
    await writeFile(file, assistant('claude-opus-5-5') + '\n');
    const fixed = new Date('2026-12-14T10:00:00Z');
    await utimes(file, fixed, fixed);
    assert.equal(await readSessionModelFromTranscriptTail(file), 'claude-opus-5-5');

    await writeFile(file, assistant('claude-haiku-5-5') + '\n');
    await utimes(file, fixed, fixed);
    assert.equal(await readSessionModelFromTranscriptTail(file), 'claude-opus-5-5', 'same mtime: cached');

    const later = new Date('2026-12-14T10:05:00Z');
    await utimes(file, later, later);
    assert.equal(await readSessionModelFromTranscriptTail(file), 'claude-haiku-5-5', 'new mtime: read again');
  });
});

test('one tail read gives the model and when the cache runs out', async () => {
  await withTranscript(async (file) => {
    const row = JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-14T10:00:00.000Z',
      message: { role: 'assistant', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 9, cache_creation: { ephemeral_1h_input_tokens: 9 } }, content: [] },
    });
    await writeFile(file, row + '\n');
    assert.deepEqual(await readSessionTranscriptTail(file), {
      model: 'claude-opus-5-5',
      cache: { lastRequestAt: '2026-12-14T10:00:00.000Z', ttlMs: 3_600_000 },
      asksUser: false,
    });
    assert.deepEqual(await readSessionCacheFromTranscriptTail(file), { lastRequestAt: '2026-12-14T10:00:00.000Z', ttlMs: 3_600_000 });
    assert.equal(await readSessionCacheFromTranscriptTail(null), null);
  });
});

test('a session asks the person only when the conversation stops at a question', async () => {
  const reply = (...content: unknown[]) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content } });
  const text = (value: string) => ({ type: 'text', text: value });
  const cases: Array<[boolean, unknown[]]> = [
    [true, [reply(text('Fatto.\n\nVuoi che pubblichi?')), { type: 'system' }]],
    [true, [reply(text('Quale preferisci?\n\n1. Rosso\n2. Blu'))]],
    [false, [reply(text('Vuoi che pubblichi?')), { type: 'user', message: { role: 'user', content: 'sì' } }]],
    [false, [reply(text('Procedo?')), reply({ type: 'tool_use', id: 't', name: 'Bash', input: {} })]],
    [false, [reply(text('Perché? Per il colore.\n\nOra funziona: vedi https://x.it/?a=1'))]],
  ];
  await withTranscript(async (file) => {
    for (const [index, [expected, rows]] of cases.entries()) {
      await writeFile(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
      const at = new Date(Date.UTC(2026, 11, 14, 10, index));
      await utimes(file, at, at);
      assert.equal((await readSessionTranscriptTail(file)).asksUser, expected, JSON.stringify(rows));
    }
  });
});

test('has no model for a missing file or a missing path', async () => {
  assert.equal(await readSessionModelFromTranscriptTail('/nowhere/at/all.jsonl'), null);
  assert.equal(await readSessionModelFromTranscriptTail(null), null);
});
