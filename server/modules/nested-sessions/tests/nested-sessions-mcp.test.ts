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

test('the project tools reach the app, also outside a session', async () => {
  const posts: unknown[] = [];
  await handleNestedSessionsMessage(call('rename_project', { project: 'p1', name: 'Nuovo' }), '', async (action, body) => {
    posts.push([action, body]);
    return {};
  });
  assert.deepEqual(posts, [['projects/rename', { project: 'p1', name: 'Nuovo', callerSessionId: '' }]]);
});

test('a notification gets no answer', async () => {
  assert.equal(await handleNestedSessionsMessage({ method: 'notifications/initialized' }, 'parent-1'), undefined);
});

test('the Chrome tools reach the app with the session they are called from', async () => {
  const posts: unknown[] = [];
  await handleNestedSessionsMessage(call('use_my_chrome', { task: 'Read the title' }), 'parent-1', async (action, body) => {
    posts.push([action, body]);
    return {};
  });
  assert.deepEqual(posts, [['chrome/start', { task: 'Read the title', callerSessionId: 'parent-1' }]]);
});
