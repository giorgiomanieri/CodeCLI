import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';

import { sendSocketMessage } from '@/modules/shell/utils/socket';
import type { ShellInputBridge, TerminalDeliveryOutcome } from '@/shared/types';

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

    return inputBridge.attach((data) => {
      const socket = wsRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return false;
      }
      sendSocketMessage(socket, { type: 'input', data });
      return true;
    }, (data) => deliverThrough(wsRef.current, data));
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
