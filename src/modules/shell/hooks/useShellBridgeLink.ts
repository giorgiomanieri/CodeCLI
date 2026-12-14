import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';

import { sendSocketMessage } from '@/modules/shell/utils/socket';
import type { ShellInputBridge } from '@/shared/types';

type UseShellBridgeLinkOptions = {
  inputBridge: ShellInputBridge | null;
  wsRef: MutableRefObject<WebSocket | null>;
  isConnected: boolean;
  isConnecting: boolean;
  isPtyLive: boolean;
  connectToShell: () => void;
  disconnectFromShell: () => void;
};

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
    });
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
      if (!state.isConnected) {
        state.connectToShell();
      } else if (!state.isPtyLive) {
        state.disconnectFromShell();
      }
    });
  }, [inputBridge]);
}
