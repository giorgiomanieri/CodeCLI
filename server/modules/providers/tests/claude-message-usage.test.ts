import assert from 'node:assert/strict';
import test from 'node:test';

import { ClaudeSessionsProvider } from '@/modules/providers/list/claude/claude-sessions.provider.js';

const SESSION_ID = 'claude-usage-session';

const usage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
});

/** One assistant transcript row as Claude Code writes it: one content block per row, usage beside the id. */
const assistantRow = (uuid: string, messageId: string | undefined, rowUsage: unknown, content: unknown, model = 'claude-opus-5') => ({
  parentUuid: 'user-1',
  isSidechain: false,
  type: 'assistant',
  uuid,
  timestamp: '2026-07-10T00:00:01.000Z',
  sessionId: SESSION_ID,
  message: {
    role: 'assistant',
    model,
    ...(messageId === undefined ? {} : { id: messageId }),
    ...(rowUsage === undefined ? {} : { usage: rowUsage }),
    content,
  },
});

test('usageCarriedOnAssistantMessage', () => {
  const messages = new ClaudeSessionsProvider().normalizeMessage(
    assistantRow('asst-1', 'msg_1', usage(120, 340, 5000, 70), [{ type: 'text', text: 'Here is the plan.' }]),
    SESSION_ID,
  );

  const prose = messages.find((message) => message.kind === 'text');
  assert.deepEqual(prose?.responseUsage, usage(120, 340, 5000, 70));
  assert.equal(prose?.responseUsageId, 'msg_1');
});

test('a user turn and a row without usage carry none', () => {
  const provider = new ClaudeSessionsProvider();
  const [turn] = provider.normalizeMessage(
    { type: 'user', uuid: 'user-1', timestamp: '2026-07-10T00:00:00.000Z', sessionId: SESSION_ID, message: { role: 'user', content: 'Plan it.' } },
    SESSION_ID,
  );
  assert.equal(turn?.responseUsage, undefined);

  const [bare] = provider.normalizeMessage(
    assistantRow('asst-2', 'msg_2', undefined, [{ type: 'text', text: 'No usage here.' }]),
    SESSION_ID,
  );
  assert.equal(bare?.responseUsage, undefined);
});

test('a locally fabricated row carries no usage', () => {
  const [prose] = new ClaudeSessionsProvider().normalizeMessage(
    assistantRow('asst-3', 'msg_3', usage(0, 0), [{ type: 'text', text: 'Claude usage limit reached.' }], '<synthetic>'),
    SESSION_ID,
  );
  assert.equal(prose?.responseUsage, undefined);
});

test('a response split over several rows reports its usage once, on its text', () => {
  const messages = new ClaudeSessionsProvider().normalizeTranscript(
    [
      assistantRow('asst-a', 'msg_a', usage(10, 5), [{ type: 'thinking', thinking: 'hmm' }]),
      assistantRow('asst-b', 'msg_a', usage(10, 40), [{ type: 'text', text: 'Looking.' }]),
      assistantRow('asst-c', 'msg_a', usage(10, 90, 300), [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/a.ts' } }]),
      assistantRow('asst-d', 'msg_b', usage(20, 15), [{ type: 'text', text: 'Done.' }]),
    ],
    SESSION_ID,
  );

  const carriers = messages.filter((message) => message.responseUsage);
  assert.equal(carriers.length, 2);

  // The last row of the id holds the final counts; they sit on the response's prose.
  const first = messages.find((message) => message.kind === 'text' && message.content === 'Looking.');
  assert.deepEqual(first?.responseUsage, usage(10, 90, 300));
  assert.equal(first?.responseUsageId, 'msg_a');

  const second = messages.find((message) => message.kind === 'text' && message.content === 'Done.');
  assert.deepEqual(second?.responseUsage, usage(20, 15));
});

test('a response with no prose reports its usage on its last block', () => {
  const messages = new ClaudeSessionsProvider().normalizeTranscript(
    [
      assistantRow('asst-a', 'msg_a', usage(10, 5), [{ type: 'thinking', thinking: 'hmm' }]),
      assistantRow('asst-b', 'msg_a', usage(10, 60), [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/a.ts' } }]),
    ],
    SESSION_ID,
  );

  const carriers = messages.filter((message) => message.responseUsage);
  assert.equal(carriers.length, 1);
  assert.equal(carriers[0]?.kind, 'tool_use');
  assert.deepEqual(carriers[0]?.responseUsage, usage(10, 60));
});
