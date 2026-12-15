import { expect, test } from 'vitest';

import { findRunningOperation } from '@/modules/chat/utils/runningOperation';
import type { ChatMessage } from '@/shared/types';

const tool = (toolName: string, toolInput: unknown, done = false): ChatMessage => ({
  type: 'assistant', timestamp: '2026-01-01T00:00:00.000Z', isToolUse: true, toolName, toolInput,
  toolResult: done ? { content: 'ok' } : null,
} as ChatMessage);

test('the call without a result is the running operation, on one line', () => {
  expect(findRunningOperation([tool('Read', { file_path: '/a.ts' }, true), tool('Bash', { command: 'npm test &&\n  npm run lint' })]))
    .toEqual({ toolName: 'Bash', detail: 'npm test && npm run lint', since: Date.parse('2026-01-01T00:00:00.000Z') });
});

test('nothing runs once the last call has its result', () => {
  expect(findRunningOperation([tool('Bash', { command: 'npm test' }, true)])).toBeNull();
});

test('waiting for a script names the script', () => {
  expect(findRunningOperation([tool('Bash', { command: 'npm run build' }, true), tool('Poll', {})])?.detail).toBe('npm run build');
});

test('a message sent while a tool runs does not hide it', () => {
  const sent = { type: 'user', content: 'quanto manca?', timestamp: '2026-01-01T00:01:00.000Z' } as ChatMessage;
  expect(findRunningOperation([tool('Bash', { command: 'npm test' }), sent])?.detail).toBe('npm test');
});
