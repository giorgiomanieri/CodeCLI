import assert from 'node:assert/strict';
import test from 'node:test';

import { handleNestedSessionsMessage } from '../nested-sessions-mcp.js';

const call = (name: string, args: Record<string, unknown>) =>
  ({ id: 1, method: 'tools/call', params: { name, arguments: args } });

test('create_nested_session nests under the session Claude runs in', async () => {
  const posts: unknown[] = [];
  const result = await handleNestedSessionsMessage(call('create_nested_session', { name: ' Pino ' }), 'parent-1', async (action, body) => {
    posts.push([action, body]);
    return { sessionId: 'child-1' };
  });
  assert.deepEqual(posts, [['create', { parentSessionId: 'parent-1', name: 'Pino', prompt: '' }]]);
  assert.deepEqual(result, { content: [{ type: 'text', text: '{"sessionId":"child-1"}' }] });
});

test('outside a CodeCLI session the tool explains itself instead of calling the app', async () => {
  const result = await handleNestedSessionsMessage(call('create_nested_session', { name: 'Pino' }), '', async () => assert.fail('must not call'));
  assert.equal((result as { isError?: boolean }).isError, true);
});

test('a notification gets no answer', async () => {
  assert.equal(await handleNestedSessionsMessage({ method: 'notifications/initialized' }, 'parent-1'), undefined);
});
