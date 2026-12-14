import assert from 'node:assert/strict';
import test from 'node:test';

import { mapCliOptionsToSDK, readClaudeLiveProgress } from '@/modules/providers/list/claude/claude-runtime.provider.js';

const ev = (event: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: 'stream_event', event, ...extra });

test('the SDK is asked for partial messages', () => {
  assert.equal(mapCliOptionsToSDK({}).includePartialMessages, true);
});

test('text deltas of the main thread stream and end with their block', () => {
  const blocks = new Set<number>();
  const run = (m: Record<string, unknown>) => readClaudeLiveProgress(m, blocks, 's1');
  assert.deepEqual(run(ev({ type: 'message_start' })), []);
  assert.deepEqual(run(ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })), []);
  const d = run(ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ciao' } }));
  assert.equal(d.length, 1);
  assert.equal(d[0].kind, 'stream_delta');
  assert.equal(d[0].content, 'Ciao');
  const end = run(ev({ type: 'content_block_stop', index: 0 }));
  assert.equal(end[0].kind, 'stream_end');
  assert.deepEqual(run(ev({ type: 'content_block_stop', index: 0 })), []);
});

test('a starting tool and tool progress become status lines', () => {
  const blocks = new Set<number>();
  const start = readClaudeLiveProgress(ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', name: 'Bash' } }), blocks, 's1');
  assert.equal(start[0].kind, 'status');
  assert.equal(start[0].text, 'Bash');
  const prog = readClaudeLiveProgress({ type: 'tool_progress', tool_name: 'Bash', elapsed_time_seconds: 4.6 }, blocks, 's1');
  assert.equal(prog[0].text, 'Bash · 5 s');
});

test('thinking deltas and subagent traffic are left out', () => {
  const blocks = new Set<number>([0]);
  assert.deepEqual(readClaudeLiveProgress(ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'x' } }), blocks, 's1'), []);
  assert.deepEqual(readClaudeLiveProgress(ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x' } }, { parent_tool_use_id: 't1' }), blocks, 's1'), []);
});
