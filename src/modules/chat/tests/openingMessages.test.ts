import assert from 'node:assert/strict';

import { test } from 'vitest';

import { needsMoreOpeningRows } from '@/modules/chat/utils/sessionMessagePagination';
import type { NormalizedMessage } from '@/shared/types';

const rows = (count: number, extra: object) => Array.from({ length: count }, (_, id) => ({ id: String(id), ...extra }) as NormalizedMessage);
const text = { kind: 'text', role: 'assistant', content: 'ciao' };

test('an opened session goes on loading until 20 messages are there, not counting tools', () => {
  assert.equal(needsMoreOpeningRows([...rows(18, { kind: 'tool_use' }), ...rows(2, text)]), true);
  assert.equal(needsMoreOpeningRows([...rows(300, { kind: 'tool_use' }), ...rows(20, text)]), false);
  assert.equal(needsMoreOpeningRows(rows(1000, { kind: 'tool_use' })), false);
  assert.equal(needsMoreOpeningRows(rows(1, { ...text, contextCleared: true })), false);
});
