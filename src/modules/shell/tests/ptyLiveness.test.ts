import assert from 'node:assert/strict';

import { test } from 'vitest';

import { nextPtyLiveness } from '@/modules/shell/hooks/useShellConnection';

/**
 * An open socket is not a running terminal: the server only writes input to a
 * spawned process and drops it silently otherwise. The terminal counts as live
 * from its first output until it exits or the server refuses to start it.
 */

test('an open socket with no output yet is not live', () => {
  assert.equal(nextPtyLiveness(false, { type: 'claude_theme', colorScheme: 'dark' }), false);
});

test('the first output makes the terminal live', () => {
  assert.equal(nextPtyLiveness(false, { type: 'output', data: 'Welcome' }), true);
});

test('an error frame means no process was started', () => {
  assert.equal(nextPtyLiveness(true, { type: 'error', message: 'Invalid session ID' }), false);
});

test('the exit notice ends liveness', () => {
  assert.equal(
    nextPtyLiveness(true, { type: 'output', data: '\r\n\x1b[33mProcess exited with code 0\x1b[0m\r\n' }),
    false,
  );
});

test('ordinary output keeps a live terminal live', () => {
  assert.equal(nextPtyLiveness(true, { type: 'output', data: 'more' }), true);
});
