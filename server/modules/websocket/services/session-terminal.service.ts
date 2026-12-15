import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

import { WebSocket } from 'ws';

import type { TuiState } from '@/shared/types.js';

import { handleShellConnection } from './shell-websocket.service.js';

type OpenTerminalInput = { sessionId: string; projectPath: string; message?: string };
/** `dialog`: Claude waits for the person's choice. `ended`: the terminal closed. `timeout`: its prompt never came. */
type OpenTerminalOutcome = 'ready' | 'delivered' | 'dialog' | 'ended' | 'timeout';

const READY_TIMEOUT_MS = 60_000;
const ACK_TIMEOUT_MS = 5_000;
// Enter in the same chunk as the text can be read as part of the paste.
const ENTER_DELAY_MS = 150;
// All control characters but tab and newline: an ESC would end the paste early or type keys.
const UNSAFE_CONTROL_CHARACTERS = /[\x00-\x08\x0b-\x1f\x7f]/g;

// The gateway's own notice; a conversation that quotes these words is not an exit.
const EXIT_NOTICE = /^\r\n\x1b\[33mProcess exited with code/;

const pasteOf = (message: string): string =>
  `\x1b[200~${message.replace(/\r\n?/g, '\n').replace(UNSAFE_CONTROL_CHARACTERS, '').trim()}\x1b[201~`;

/** The last opening of each session: two messages at once would mix in one input box. */
const openings = new Map<string, Promise<unknown>>();

async function openOnce(
  { sessionId, projectPath, message }: OpenTerminalInput,
  dependencies: Parameters<typeof handleShellConnection>[1],
  readyTimeoutMs: number,
): Promise<OpenTerminalOutcome> {
  const frames = new EventEmitter();
  let isEnded = false;
  let tui: TuiState | null = null;
  // The server is a client of its own shell gateway: the same launch, replay,
  // refusals and idle closing as the chat's hidden terminal.
  const socket = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN as number,
    send(raw: string) {
      const frame = JSON.parse(raw) as { type: string; data?: string; message?: string; id?: string } & Partial<TuiState>;
      if (frame.type === 'tui_state') tui = { ready: frame.ready === true, dialog: frame.dialog ?? null };
      if (frame.type === 'error' || (frame.type === 'output' && EXIT_NOTICE.test(frame.data ?? ''))) isEnded = true;
      frames.emit('frame', frame);
    },
  });
  const write = (frame: Record<string, unknown>) => socket.emit('message', JSON.stringify(frame));
  const waitFor = <T>(read: (frame?: { type: string; id?: string }) => T | null, timeoutMs: number) => new Promise<T | null>((resolve) => {
    const finish = (value: T | null) => {
      clearTimeout(timer);
      frames.off('frame', onFrame);
      resolve(value);
    };
    const onFrame = (frame?: { type: string; id?: string }) => {
      const value = read(frame);
      if (value !== null) finish(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    frames.on('frame', onFrame);
    onFrame();
  });
  const type = (data: string) => {
    const id = randomUUID();
    const acknowledged = waitFor<OpenTerminalOutcome>((frame) => {
      if (isEnded) return 'ended';
      if (frame?.id !== id) return null;
      if (frame.type === 'input_ack') return 'delivered';
      return frame.type === 'input_error' ? 'dialog' : null;
    }, ACK_TIMEOUT_MS);
    write({ type: 'input', id, data });
    return acknowledged;
  };

  handleShellConnection(socket as unknown as WebSocket, dependencies);
  try {
    write({ type: 'init', projectPath, sessionId, hasSession: true, provider: 'claude', role: 'bridge' });
    write({ type: 'tui_state_request' });
    const screen = await waitFor<OpenTerminalOutcome>(() => {
      if (isEnded) return 'ended';
      if (tui?.dialog) return 'dialog';
      return tui?.ready ? 'ready' : null;
    }, readyTimeoutMs);
    if (screen !== 'ready') return screen ?? 'timeout';
    if (!message?.trim()) return 'ready';
    if (dependencies.hasOpenHookRequest?.(sessionId)) return 'dialog';

    const pasted = await type(pasteOf(message));
    if (pasted !== 'delivered') return pasted ?? 'timeout';
    await new Promise((resolve) => setTimeout(resolve, ENTER_DELAY_MS));
    return await type('\r') ?? 'timeout';
  } finally {
    socket.readyState = WebSocket.CLOSED;
    // Leaves the terminal running, with no screen attached.
    socket.emit('close');
  }
}

/**
 * Turns a Claude session's terminal on with no client attached, or joins the
 * one that runs, and types `message` there once Claude is at its prompt; at
 * work, Claude queues it. A message never answers a dialog. Used by the
 * nested-sessions module, through the server, when an agent opens a session.
 */
export async function openSessionTerminal(
  input: OpenTerminalInput,
  dependencies: Parameters<typeof handleShellConnection>[1],
  readyTimeoutMs = READY_TIMEOUT_MS,
): Promise<OpenTerminalOutcome> {
  const opening = (openings.get(input.sessionId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => openOnce(input, dependencies, readyTimeoutMs));
  openings.set(input.sessionId, opening);
  try {
    return await opening;
  } finally {
    if (openings.get(input.sessionId) === opening) openings.delete(input.sessionId);
  }
}
