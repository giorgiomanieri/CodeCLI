import assert from 'node:assert/strict';

import { test } from 'vitest';

import { createSocketOutbox } from '@/shared/socketOutbox';

/**
 * An answer to a card (permission, plan, question) given while the chat socket reconnects is
 * kept and sent once it is open again, instead of being dropped. Other messages are not kept.
 */

test('a permission answer is kept while the socket is closed and sent once it opens', () => {
  const outbox = createSocketOutbox();
  assert.equal(outbox.keep({ type: 'chat.permission-response', requestId: 'r1', allow: true }), true);
  assert.equal(outbox.keep({ type: 'chat.permission-response', requestId: 'r2', allow: false }), true);

  const sent: unknown[] = [];
  outbox.flush((message) => sent.push(message));

  assert.deepEqual(sent, [
    { type: 'chat.permission-response', requestId: 'r1', allow: true },
    { type: 'chat.permission-response', requestId: 'r2', allow: false },
  ]);
  const again: unknown[] = [];
  outbox.flush((message) => again.push(message));
  assert.deepEqual(again, [], 'sent once');
});

test('a second answer to the same card replaces the first', () => {
  const outbox = createSocketOutbox();
  outbox.keep({ type: 'chat.permission-response', requestId: 'r1', allow: true });
  outbox.keep({ type: 'chat.permission-response', requestId: 'r1', allow: false, message: 'no' });

  const sent: unknown[] = [];
  outbox.flush((message) => sent.push(message));
  assert.deepEqual(sent, [{ type: 'chat.permission-response', requestId: 'r1', allow: false, message: 'no' }]);
});

test('other messages are not kept', () => {
  const outbox = createSocketOutbox();
  assert.equal(outbox.keep({ type: 'terminal-hooks.watch', sessionId: 's' }), false);
  assert.equal(outbox.keep('not an object'), false);
  const sent: unknown[] = [];
  outbox.flush((message) => sent.push(message));
  assert.deepEqual(sent, []);
});
