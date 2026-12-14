import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test, { type TestContext } from 'node:test';

import { WebSocket } from 'ws';

import { handleShellConnection } from '@/modules/websocket/services/shell-websocket.service.js';

import { IDLE_PROMPT, PERMISSION_DIALOG } from './tui-output.fixture.js';

/**
 * The chat writes blindly into the hidden terminal. While the TUI shows a selection dialog that
 * the chat has no card for (no hook request open), a chat write would answer it: its Enter
 * confirms the highlighted option. Such a write is refused with reason 'tui-dialog'; what the
 * person types in the terminal panel still goes through.
 */

function createFakeSocket() {
  const socket = new EventEmitter() as EventEmitter & { readyState: number; frames: string[]; send: (data: string) => void };
  socket.readyState = WebSocket.OPEN;
  socket.frames = [];
  socket.send = (data: string) => socket.frames.push(data);
  return socket;
}

function createFakePty() {
  let dataListener: ((data: string) => void) | null = null;
  let exitListener: ((event: { exitCode: number }) => void) | null = null;
  return {
    writes: [] as string[],
    killed: false,
    onData(listener: (data: string) => void) { dataListener = listener; return { dispose: () => undefined }; },
    onExit(listener: (event: { exitCode: number }) => void) { exitListener = listener; return { dispose: () => undefined }; },
    emitData(data: string) { dataListener?.(data); },
    emitExit() { exitListener?.({ exitCode: 0 }); },
    write(data: string) { this.writes.push(data); },
    resize() {},
    kill() { this.killed = true; },
  };
}

function startClaudeShell(t: TestContext, hookOpen: { value: boolean }) {
  t.mock.method(console, 'log', () => undefined);
  const pty = createFakePty();
  const sessionId = `tui-${randomUUID()}`;
  const asked: Array<string | null> = [];
  const dependencies = {
    resolveProviderSessionId: () => null,
    spawnPty: (() => pty) as never,
    hasOpenHookRequest: (appSessionId: string | null) => {
      asked.push(appSessionId);
      return hookOpen.value;
    },
  };
  const attach = (role: 'bridge' | 'panel') => {
    const socket = createFakeSocket();
    handleShellConnection(socket as never, dependencies);
    socket.emit('message', JSON.stringify({
      type: 'init', projectPath: process.cwd(), sessionId, hasSession: false, provider: 'claude', role,
    }));
    socket.frames.length = 0;
    return socket;
  };
  t.after(() => pty.emitExit());
  return { pty, attach, sessionId, asked };
}

const framesOf = (socket: { frames: string[] }) => socket.frames.map((frame) => JSON.parse(frame));

test('a chat write while the TUI shows a dialog with no card is refused, and nothing reaches the pty', (t) => {
  const shell = startClaudeShell(t, { value: false });
  const bridge = shell.attach('bridge');
  shell.pty.emitData(PERMISSION_DIALOG);
  bridge.frames.length = 0;

  bridge.emit('message', JSON.stringify({ type: 'input', data: 'sei bloccato?', id: 'in-1' }));

  assert.deepEqual(shell.pty.writes, []);
  assert.deepEqual(framesOf(bridge), [{ type: 'input_error', id: 'in-1', reason: 'tui-dialog' }]);
  assert.deepEqual(shell.asked, [shell.sessionId]);
});

test('typing in the terminal panel still answers the dialog', (t) => {
  const shell = startClaudeShell(t, { value: false });
  const panel = shell.attach('panel');
  shell.pty.emitData(PERMISSION_DIALOG);

  panel.emit('message', JSON.stringify({ type: 'input', data: '1' }));

  assert.deepEqual(shell.pty.writes, ['1']);
});

test('with a hook request open (the chat shows its card), a chat write goes through', (t) => {
  const shell = startClaudeShell(t, { value: true });
  const bridge = shell.attach('bridge');
  shell.pty.emitData(PERMISSION_DIALOG);
  bridge.frames.length = 0;

  bridge.emit('message', JSON.stringify({ type: 'input', data: 'hello', id: 'in-2' }));

  assert.deepEqual(shell.pty.writes, ['hello']);
  assert.deepEqual(framesOf(bridge), [{ type: 'input_ack', id: 'in-2' }]);
});

test('once the prompt is back, chat writes go through again', (t) => {
  const shell = startClaudeShell(t, { value: false });
  const bridge = shell.attach('bridge');
  shell.pty.emitData(PERMISSION_DIALOG);
  shell.pty.emitData(IDLE_PROMPT);
  bridge.frames.length = 0;

  bridge.emit('message', JSON.stringify({ type: 'input', data: 'hello', id: 'in-3' }));

  assert.deepEqual(shell.pty.writes, ['hello']);
  assert.deepEqual(framesOf(bridge), [{ type: 'input_ack', id: 'in-3' }]);
});
