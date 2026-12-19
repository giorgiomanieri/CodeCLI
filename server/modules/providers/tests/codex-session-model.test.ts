import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { CodexProviderModels } from '@/modules/providers/list/codex/codex-models.provider.js';

/** A session's own model comes from its rollout, not from config.toml. */

const rows = (...entries: object[]) => `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;

const withRollout = async (content: string, run: (rolloutPath: string) => Promise<void>) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'codex-rollout-'));
  try {
    const rolloutPath = path.join(directory, 'rollout-2026-12-19-thread.jsonl');
    await writeFile(rolloutPath, content);
    await run(rolloutPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const adapter = (rolloutPath: string | null) => new CodexProviderModels({
  readConfiguredModel: async () => 'gpt-6.2-sol',
  readSessionRolloutPath: () => rolloutPath,
  readBedrockTarget: async () => null,
  readAccountCatalog: async () => null,
});

test('a session started with -m reads as that model, not the one config.toml names', async () => {
  await withRollout(rows(
    { type: 'session_meta', payload: { id: 'thread' } },
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [] } },
  ), async (rolloutPath) => {
    assert.deepEqual(await adapter(rolloutPath).getCurrentActiveModel('thread'), { model: 'gpt-6.3-astra' });
  });
});

test('the last turn wins when the model was changed during the session', async () => {
  await withRollout(rows(
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    { type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
    { type: 'turn_context', payload: { model: 'gpt-6.4' } },
  ), async (rolloutPath) => {
    assert.equal((await adapter(rolloutPath).getCurrentActiveModel('thread')).model, 'gpt-6.4');
  });
});

test('a long session whose model is named only at its start still reads as that model', async () => {
  const filler = { type: 'response_item', payload: { type: 'function_call_output', output: 'x'.repeat(4000) } };
  await withRollout(rows(
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
    ...Array.from({ length: 100 }, () => filler),
  ), async (rolloutPath) => {
    assert.equal((await adapter(rolloutPath).getCurrentActiveModel('thread')).model, 'gpt-6.3-astra');
  });
});

test('the newer rollout rows name the model too: settings applied and token usage', async () => {
  await withRollout(rows(
    { type: 'event_msg', payload: { type: 'thread_settings_applied', thread_settings: { model: 'gpt-6.3-astra' } } },
  ), async (rolloutPath) => {
    assert.equal((await adapter(rolloutPath).getCurrentActiveModel('thread')).model, 'gpt-6.3-astra');
  });
  await withRollout(rows(
    { type: 'turn_context', payload: { model: 'gpt-6.2-sol' } },
    { type: 'token_usage_record', payload: { model: 'gpt-6.3-astra' } },
  ), async (rolloutPath) => {
    assert.equal((await adapter(rolloutPath).getCurrentActiveModel('thread')).model, 'gpt-6.3-astra');
  });
});

test('without a rollout or a turn, config.toml still answers', async () => {
  assert.equal((await adapter(null).getCurrentActiveModel('thread')).model, 'gpt-6.2-sol');
  assert.equal((await adapter(path.join(os.tmpdir(), 'missing-rollout.jsonl')).getCurrentActiveModel('thread')).model, 'gpt-6.2-sol');
  await withRollout(rows({ type: 'session_meta', payload: { id: 'thread' } }), async (rolloutPath) => {
    assert.equal((await adapter(rolloutPath).getCurrentActiveModel('thread')).model, 'gpt-6.2-sol');
  });
  assert.equal((await adapter(null).getCurrentActiveModel()).model, 'gpt-6.2-sol');
});
