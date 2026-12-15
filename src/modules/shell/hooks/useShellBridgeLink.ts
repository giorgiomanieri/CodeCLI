import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';

import { sendSocketMessage } from '@/modules/shell/utils/socket';
import type { ShellInputBridge, TerminalDeliveryOutcome, TuiMods, TuiState } from '@/shared/types';

type UseShellBridgeLinkOptions = {
  inputBridge: ShellInputBridge | null;
  wsRef: MutableRefObject<WebSocket | null>;
  isConnected: boolean;
  isConnecting: boolean;
  isPtyLive: boolean;
  connectToShell: () => void;
  disconnectFromShell: () => void;
};

/** How long a write waits for the server's ack before it counts as not delivered. */
const INPUT_ACK_TIMEOUT_MS = 10000;

let nextInputId = 0;

/**
 * Writes `data` with an id and resolves 'delivered' once the server acknowledges it reached a
 * live pty; 'refused' (or 'tui-dialog') on its refusal; 'not-sent' with no open socket; and
 * 'unknown' when the socket closes or no answer comes in time, since the write may have been
 * made. The composer never takes an unconfirmed write for a sent message.
 */
function deliverThrough(socket: WebSocket | null, data: string): Promise<TerminalDeliveryOutcome> {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return Promise.resolve('not-sent');
  }
  nextInputId += 1;
  const id = `input-${Date.now().toString(36)}-${nextInputId}`;
  return new Promise<TerminalDeliveryOutcome>((resolve) => {
    const finish = (outcome: TerminalDeliveryOutcome) => {
      window.clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
      resolve(outcome);
    };
    const onMessage = (event: MessageEvent | { data: unknown }) => {
      if (typeof event.data !== 'string') {
        return;
      }
      let message: { type?: unknown; id?: unknown; reason?: unknown } | null = null;
      try {
        message = JSON.parse(event.data) as { type?: unknown; id?: unknown; reason?: unknown };
      } catch {
        return;
      }
      if (message?.id !== id) {
        return;
      }
      if (message.type === 'input_ack') {
        finish('delivered');
      } else if (message.type === 'input_error') {
        finish(message.reason === 'tui-dialog' ? 'tui-dialog' : 'refused');
      }
    };
    const onClose = () => finish('unknown');
    const timer = window.setTimeout(() => finish('unknown'), INPUT_ACK_TIMEOUT_MS);
    socket.addEventListener('message', onMessage as EventListener);
    socket.addEventListener('close', onClose);
    sendSocketMessage(socket, { type: 'input', data, id });
  });
}

/** How long choosing an option may take: the server walks to it one arrow key at a time. */
const DIALOG_ANSWER_TIMEOUT_MS = 35000;

function readFrame(event: MessageEvent): Record<string, unknown> | null {
  if (typeof event.data !== 'string') return null;
  try {
    return JSON.parse(event.data) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Answers the dialog on the terminal's screen; true once the server confirmed the option there. */
function answerDialogThrough(socket: WebSocket, dialogId: string, optionIndex: number | null): Promise<boolean> {
  if (socket.readyState !== WebSocket.OPEN) return Promise.resolve(false);
  nextInputId += 1;
  const id = `dialog-${Date.now().toString(36)}-${nextInputId}`;
  return new Promise<boolean>((resolve) => {
    const finish = (answered: boolean) => {
      window.clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      socket.removeEventListener('close', onClose);
      resolve(answered);
    };
    const onMessage = (event: MessageEvent) => {
      const frame = readFrame(event);
      if (frame?.type === 'tui_dialog_answered' && frame.id === id) finish(frame.ok === true);
    };
    const onClose = () => finish(false);
    const timer = window.setTimeout(() => finish(false), DIALOG_ANSWER_TIMEOUT_MS);
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', onClose);
    sendSocketMessage(socket, { type: 'tui_dialog_answer', id, dialogId, optionIndex });
  });
}

/** Reports the terminal's screen to the bridge for as long as the socket is linked; returns the unlink function. */
function linkScreen(inputBridge: ShellInputBridge, socket: WebSocket | null): () => void {
  const screen = socket ? inputBridge.attachScreen?.(
    (dialogId, optionIndex) => answerDialogThrough(socket, dialogId, optionIndex),
    (col, row, action) => sendSocketMessage(socket, { type: 'tui_mouse', col, row, action }),
  ) : undefined;
  if (!socket || !screen) return () => undefined;
  const onMessage = (event: MessageEvent) => {
    const frame = readFrame(event);
    if (frame?.type === 'tui_state') {
      screen.update({
        ready: frame.ready === true,
        dialog: (frame.dialog as TuiState['dialog']) ?? null,
        ...(typeof frame.liveText === 'string' ? { liveText: frame.liveText } : {}),
      });
    } else if (frame?.type === 'tui_mods' && frame.mods) {
      screen.updateMods(frame.mods as TuiMods);
    }
  };
  socket.addEventListener('message', onMessage);
  sendSocketMessage(socket, { type: 'tui_state_request' });
  return () => {
    socket.removeEventListener('message', onMessage);
    screen.detach();
  };
}

/**
 * Links the Shell's connection to the chat composer's input bridge.
 *
 * While a process runs in the pty (an open socket and the first output seen),
 * the bridge gets a sender, so `ensureReady` resolves only once the pty is
 * live. When the composer finds the terminal gone it calls the resume handler:
 * a closed socket is reconnected (the init carries `hasSession`, so the server
 * runs `claude --resume`); an open socket whose pty ended is dropped, and the
 * auto-connect then opens a new one. Nothing happens while a connection is
 * already being made.
 */
export function useShellBridgeLink({
  inputBridge,
  wsRef,
  isConnected,
  isConnecting,
  isPtyLive,
  connectToShell,
  disconnectFromShell,
}: UseShellBridgeLinkOptions): void {
  // The sender reads the socket at send time and reports a write it could not
  // make, so the composer keeps the message instead of clearing it.
  useEffect(() => {
    if (!inputBridge || !isConnected || !isPtyLive) {
      return undefined;
    }

    // Before the sender: a composer that waits for the terminal reads its screen as soon as it is attached.
    const unlinkScreen = linkScreen(inputBridge, wsRef.current);
    const detach = inputBridge.attach((data) => {
      const socket = wsRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return false;
      }
      sendSocketMessage(socket, { type: 'input', data });
      return true;
    }, (data) => deliverThrough(wsRef.current, data));
    return () => {
      unlinkScreen();
      detach();
    };
  }, [inputBridge, isConnected, isPtyLive, wsRef]);

  // Read through a ref so the handler registered once always sees current state.
  const stateRef = useRef({ isConnected, isConnecting, isPtyLive, connectToShell, disconnectFromShell });
  stateRef.current = { isConnected, isConnecting, isPtyLive, connectToShell, disconnectFromShell };
  useEffect(() => {
    if (!inputBridge) {
      return undefined;
    }
    return inputBridge.setResumeHandler(() => {
      const state = stateRef.current;
      if (state.isConnecting) {
        return;
      }
      // Called only while the bridge has no sender: either the pty ended, or
      // a write was just refused and its exit notice has not arrived yet. An
      // open socket is dropped either way, and the auto-connect resumes.
      if (!state.isConnected) {
        state.connectToShell();
      } else {
        state.disconnectFromShell();
      }
    });
  }, [inputBridge]);
}
