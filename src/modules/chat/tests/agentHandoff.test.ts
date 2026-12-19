import assert from 'node:assert/strict';

import { test } from 'vitest';

import { endsWithLimitNotice, readHandoffReply } from '@/modules/chat/utils/agentHandoff';
import type { ChatMessage } from '@/shared/types';

const PROMPT = 'Write a handoff.';
const row = (type: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ type, content, timestamp: 0, ...extra });

test('the reply to the handoff prompt is the handoff, without tool calls', () => {
  const messages = [row('user', 'hi'), row('assistant', 'hello'), row('user', PROMPT), row('assistant', '', { isToolUse: true }), row('assistant', 'Goal: X. Next: Y.')];
  assert.equal(readHandoffReply(messages, PROMPT), 'Goal: X. Next: Y.');
});

test('no handoff when the agent ran out of tokens, failed, or said nothing', () => {
  assert.equal(readHandoffReply([row('user', PROMPT), row('assistant', 'Claude AI usage limit reached|1766140800')], PROMPT), null);
  assert.equal(readHandoffReply([row('user', PROMPT), row('assistant', "You've hit your limit · resets 3pm")], PROMPT), null);
  assert.equal(readHandoffReply([row('user', PROMPT), row('error', 'quota exceeded')], PROMPT), null);
  assert.equal(readHandoffReply([row('user', PROMPT)], PROMPT), null);
  assert.equal(readHandoffReply([row('user', 'other')], PROMPT), null);
});

test('a long handoff that mentions a rate limit is still a handoff', () => {
  const text = `We were debugging the rate limit reached error in the API client. ${'Details. '.repeat(80)}`;
  assert.equal(readHandoffReply([row('user', PROMPT), row('assistant', text)], PROMPT), text.trim());
});

test('an agent whose last word is a limit notice has run out of tokens', () => {
  assert.equal(endsWithLimitNotice([row('user', 'go'), row('assistant', "You've hit your limit · resets 3pm")]), true);
  assert.equal(endsWithLimitNotice([row('user', 'go'), row('error', 'Claude AI usage limit reached|1766140800'), row('assistant', '', { isToolUse: true })]), true);
  assert.equal(endsWithLimitNotice([row('user', 'go'), row('assistant', 'Done.')]), false);
  // A limit hit, then a new message the agent has not answered yet: nothing is known about now.
  assert.equal(endsWithLimitNotice([row('assistant', "You've hit your limit"), row('user', 'again')]), false);
});
