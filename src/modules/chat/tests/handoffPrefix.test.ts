import assert from 'node:assert/strict';

import { test } from 'vitest';

import { readUserMessage } from '@/modules/chat/utils/storedImages';
import { removeOptimisticUserEchoes } from '@/modules/chat/utils/sessionMessageReconciliation';
import type { NormalizedMessage } from '@/shared/types';

const PREFIXED = '<handoff from="claude">\nWe were fixing the login.\nNext: tests.\n</handoff>\n\ngo on';

test('a handoff in front of a prompt is read apart from what the person typed', () => {
  const message = readUserMessage(PREFIXED, undefined);
  assert.equal(message.text, 'go on');
  assert.deepEqual(message.handoff, { from: 'claude', text: 'We were fixing the login.\nNext: tests.' });
  assert.equal(readUserMessage('plain', undefined).handoff, undefined);
});

test('the echo of a prompt is retired by its persisted row that carries the handoff', () => {
  const at = new Date('2026-12-19T08:00:00.000Z').toISOString();
  const row = (id: string, content: string): NormalizedMessage => ({
    id, sessionId: 's', timestamp: at, provider: 'codex', kind: 'text', role: 'user', content,
  } as NormalizedMessage);
  const left = removeOptimisticUserEchoes([row('server-1', PREFIXED)], [row('local_1', 'go on')]);
  assert.equal(left.length, 0);
});
