import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';

import { openSessionTerminal } from '@/modules/websocket/services/session-terminal.service.js';

import { IDLE_PROMPT, PERMISSION_DIALOG } from './tui-output.fixture.js';

/** A terminal whose program draws `screen` as soon as it starts. */
function setup(t: TestContext, screen: string) {
  t.mock.method(console, 'log', () => undefined);
  const writes: string[] = [];
  let spawned = 0;
  let draw: (data: string) => void = () => undefined;
  let exit: (event: { exitCode: number }) => void = () => undefined;
  const pty = {
    onData(listener: (data: string) => void) { draw = listener; return { dispose: () => undefined }; },
    onExit(listener: (event: { exitCode: number }) => void) { exit = listener; return { dispose: () => undefined }; },
    write(data: string) { writes.push(data); },
    resize() {},
    kill() {},
  };
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: (() => { spawned += 1; setImmediate(() => draw(screen)); return pty; }) as never,
    hasOpenHookRequest: () => false,
  };
  const sessionId = `open-${randomUUID()}`;
  t.after(() => exit({ exitCode: 0 }));
  const open = (message?: string, timeoutMs = 3_000) =>
    openSessionTerminal({ sessionId, projectPath: process.cwd(), message }, dependencies, timeoutMs);
  return { open, writes, spawnedCount: () => spawned, draw: (data: string) => draw(data), exit: () => exit({ exitCode: 1 }) };
}

test('a session that is off starts, then gets the message and its Enter', async (t) => {
  const terminal = setup(t, IDLE_PROMPT);
  assert.equal(await terminal.open('prima riga\r\nseconda \x1b[201~riga'), 'delivered');
  assert.deepEqual(terminal.writes, ['\x1b[200~prima riga\nseconda [201~riga\x1b[201~', '\r']);
});

test('a session that is on keeps its terminal, and two messages never mix', async (t) => {
  const terminal = setup(t, IDLE_PROMPT);
  assert.equal(await terminal.open(), 'ready');
  // A conversation may quote the gateway's own words for an exit.
  terminal.draw('Process exited with code 1\r\n');
  assert.deepEqual(await Promise.all([terminal.open('uno'), terminal.open('due')]), ['delivered', 'delivered']);
  assert.deepEqual(terminal.writes, ['\x1b[200~uno\x1b[201~', '\r', '\x1b[200~due\x1b[201~', '\r']);
  assert.equal(terminal.spawnedCount(), 1);
});

test('a message never answers a dialog', async (t) => {
  const terminal = setup(t, PERMISSION_DIALOG);
  assert.equal(await terminal.open('sì'), 'dialog');
  assert.deepEqual(terminal.writes, []);
});

test('a terminal that closes or never gets ready is told apart', async (t) => {
  const silent = setup(t, 'loading');
  assert.equal(await silent.open('ciao', 100), 'timeout');
  const closing = setup(t, 'loading');
  const opening = closing.open('ciao');
  setTimeout(() => closing.exit(), 50);
  assert.equal(await opening, 'ended');
});
