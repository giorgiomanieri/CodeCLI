import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';

import type { Project, ProjectSession } from '@/shared/types';
import { TERMINAL_INIT_DELAY_MS } from '@/shared/constants';
import { translateServerText } from '@/shared/utils';
import { i18n } from '@/modules/i18n';
import {
  getShellWebSocketUrl,
  parseShellMessage,
  sendSocketMessage,
  type ShellClientRole,
} from '@/modules/shell/utils/socket';
import { showAtSharedSize } from '@/modules/shell/utils/sharedTerminalSize';
import { readSelectedProvider } from '@/shared/selectedProvider';
import { publishRunningBypassPermissions } from '@/shared/runningShellMode';
import { pendingUserPreferencesHydration } from '@/shared/userSettings';

const ANSI_ESCAPE_REGEX =
  /(?:\u001B\[[0-?]*[ -/]*[@-~]|\u009B[0-?]*[ -/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u009D[^\u0007\u009C]*(?:\u0007|\u009C)|\u001B[PX^_][^\u001B]*\u001B\\|[\u0090\u0098\u009E\u009F][^\u009C]*\u009C|\u001B[@-Z\\-_])/g;
// Smallest terminal size trusted for the init message, and the fallback.
const MIN_INIT_COLS = 20;
const MIN_INIT_ROWS = 5;
const DEFAULT_INIT_COLS = 120;
const DEFAULT_INIT_ROWS = 30;
const PROCESS_EXIT_REGEX = /Process exited with code (\d+)/;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

/**
 * The wait before reconnecting after the `attempt`-th failure in a row: 1 s, doubling up to
 * 30 s, give or take 20 % so many Shells (bridge, panel, devices) do not retry in step.
 */
export function reconnectDelayMs(attempt: number, random: () => number = Math.random): number {
  const step = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.min(RECONNECT_MAX_MS, Math.round(step * (0.8 + 0.4 * random())));
}

/**
 * Whether a process runs in the pty after this frame. An open socket is not
 * enough: the server writes input only to a spawned process and drops it
 * silently otherwise. Live from the first output until the exit notice or an
 * error frame (sent instead of spawning). Exported for its own test.
 */
export function nextPtyLiveness(isLive: boolean, message: { type: string; data?: unknown; [field: string]: unknown }): boolean {
  if (message.type === 'error') {
    return false;
  }
  if (message.type !== 'output') {
    return isLive;
  }
  const output = typeof message.data === 'string' ? message.data : '';
  return !PROCESS_EXIT_REGEX.test(output.replace(ANSI_ESCAPE_REGEX, ''));
}

type UseShellConnectionOptions = {
  wsRef: MutableRefObject<WebSocket | null>;
  terminalRef: MutableRefObject<Terminal | null>;
  fitAddonRef: MutableRefObject<FitAddon | null>;
  // Both optional: without them the shell is assumed visible and sized.
  terminalContainerRef?: MutableRefObject<HTMLDivElement | null>;
  isVisibleRef?: MutableRefObject<boolean>;
  selectedProjectRef: MutableRefObject<Project | null | undefined>;
  selectedSessionRef: MutableRefObject<ProjectSession | null | undefined>;
  initialCommandRef: MutableRefObject<string | null | undefined>;
  isPlainShellRef: MutableRefObject<boolean>;
  role?: ShellClientRole;
  bypassPermissionsRef: MutableRefObject<boolean>;
  isDarkModeRef: MutableRefObject<boolean>;
  onProcessCompleteRef: MutableRefObject<((exitCode: number) => void) | null | undefined>;
  isInitialized: boolean;
  autoConnect: boolean;
  closeSocket: () => void;
  clearTerminalScreen: () => void;
  onOutputRef?: MutableRefObject<(() => void) | null>;
};

type UseShellConnectionResult = {
  isConnected: boolean;
  /** Whether a process is running in the pty, so input written to it is read. */
  isPtyLive: boolean;
  isConnecting: boolean;
  claudeLaunchColorScheme: 'light' | 'dark' | null;
  /** Whether the claude in the pty runs with --dangerously-skip-permissions, as the server says; null until it has. */
  launchBypassPermissions: boolean | null;
  closeSocket: () => void;
  connectToShell: (options?: { forceRestart?: boolean }) => void;
  disconnectFromShell: (options?: { suppressAutoConnect?: boolean }) => void;
};

export function useShellConnection({
  wsRef,
  terminalRef,
  fitAddonRef,
  terminalContainerRef,
  isVisibleRef,
  selectedProjectRef,
  selectedSessionRef,
  initialCommandRef,
  isPlainShellRef,
  role = 'panel',
  bypassPermissionsRef,
  isDarkModeRef,
  onProcessCompleteRef,
  isInitialized,
  autoConnect,
  closeSocket,
  clearTerminalScreen,
  onOutputRef,
}: UseShellConnectionOptions): UseShellConnectionResult {
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  // Whether the pty behind the open socket has a running process; see
  // `nextPtyLiveness`. Gates the chat composer's writes in split view.
  const [isPtyLive, setIsPtyLive] = useState(false);
  // The theme the server says the Claude CLI in this pty was launched for. Only
  // the server knows it: a reconnect can reattach to a CLI started in another
  // theme. Null when the pty runs anything else or no socket is open.
  const [claudeLaunchColorScheme, setClaudeLaunchColorScheme] = useState<'light' | 'dark' | null>(null);
  // The mode the claude in this pty runs in (shell_state), shared with the chat of its session.
  const [launchBypassPermissions, setLaunchBypassPermissions] = useState<boolean | null>(null);
  const [modeOwner] = useState(() => Symbol('shell-connection'));
  const publishedSessionRef = useRef<string | null>(null);
  const setRunningMode = useCallback((value: boolean | null) => {
    setLaunchBypassPermissions(value);
    publishRunningBypassPermissions(publishedSessionRef.current, modeOwner, null);
    publishedSessionRef.current = isPlainShellRef.current ? null : selectedSessionRef.current?.id ?? null;
    if (value !== null && !isPlainShellRef.current) {
      publishRunningBypassPermissions(publishedSessionRef.current, modeOwner, value);
    }
  }, [isPlainShellRef, modeOwner, selectedSessionRef]);
  useEffect(() => () => publishRunningBypassPermissions(publishedSessionRef.current, modeOwner, null), [modeOwner]);
  const connectingRef = useRef(false);
  const forceRestartOnInitRef = useRef(false);
  const suppressAutoConnectRef = useRef(false);
  // A closed socket the person did not ask for: the next automatic connect waits (backoff).
  const [isWaitingToReconnect, setIsWaitingToReconnect] = useState(false);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const intentionalCloseRef = useRef(false);

  const scheduleReconnect = useCallback(() => {
    if (reconnectTimerRef.current !== null) return;
    const delay = reconnectDelayMs(reconnectAttemptRef.current);
    reconnectAttemptRef.current += 1;
    setIsWaitingToReconnect(true);
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      setIsWaitingToReconnect(false);
    }, delay);
  }, []);

  const cancelReconnectWait = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    setIsWaitingToReconnect(false);
  }, []);

  useEffect(() => () => {
    if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
  }, []);

  const handleProcessCompletion = useCallback(
    (output: string) => {
      if (!isPlainShellRef.current || !onProcessCompleteRef.current) {
        return;
      }

      const sanitizedOutput = output.replace(ANSI_ESCAPE_REGEX, '');
      const cleanOutput = sanitizedOutput;
      if (cleanOutput.includes('Process exited with code 0')) {
        onProcessCompleteRef.current(0);
        return;
      }

      const match = cleanOutput.match(PROCESS_EXIT_REGEX);
      if (!match) {
        return;
      }

      const exitCode = Number.parseInt(match[1], 10);
      if (!Number.isNaN(exitCode) && exitCode !== 0) {
        onProcessCompleteRef.current(exitCode);
      }
    },
    [isPlainShellRef, onProcessCompleteRef],
  );

  const handleSocketMessage = useCallback(
    (rawPayload: string) => {
      const message = parseShellMessage(rawPayload);
      if (!message) {
        console.error('[Shell] Error handling WebSocket message:', rawPayload);
        return;
      }

      setIsPtyLive((isLive) => nextPtyLiveness(isLive, message));

      if (message.type === 'output') {
        const output = typeof message.data === 'string' ? message.data : '';
        handleProcessCompletion(output);
        terminalRef.current?.write(output);
        onOutputRef?.current?.();
        return;
      }

      if (message.type === 'error') {
        // The server sends this instead of spawning a PTY, then keeps the
        // socket open — so without writing it out the terminal just stays
        // blank forever under a green "connected" dot. Deliberately not
        // closing the socket: `onclose` clears the screen and would erase
        // the very message being surfaced here.
        const detail = typeof message.message === 'string' && message.message
          ? translateServerText(message.message)
          : i18n.t('common:misc.shellError');
        terminalRef.current?.write(`\r\n\x1b[31m${detail}\x1b[0m\r\n`);
        return;
      }

      if (message.type === 'pty_size') {
        const { cols, rows } = message;
        if (typeof cols === 'number' && typeof rows === 'number' && cols > 0 && rows > 0) {
          const terminal = terminalRef.current;
          const container = terminalContainerRef?.current;
          if (terminal && container) {
            showAtSharedSize(terminal, container, { cols, rows }, fitAddonRef.current?.proposeDimensions());
          }
        }
        return;
      }

      if (message.type === 'claude_theme') {
        const { colorScheme } = message;
        setClaudeLaunchColorScheme(colorScheme === 'light' || colorScheme === 'dark' ? colorScheme : null);
        return;
      }

      if (message.type === 'shell_state') {
        setRunningMode(typeof message.bypassPermissions === 'boolean' ? message.bypassPermissions : null);
      }
    },
    [fitAddonRef, handleProcessCompletion, onOutputRef, setRunningMode, terminalContainerRef, terminalRef],
  );

  const connectWebSocket = useCallback(
    (isConnectionLocked = false) => {
      if ((connectingRef.current && !isConnectionLocked) || isConnecting || isConnected) {
        return;
      }

      try {
        const wsUrl = getShellWebSocketUrl();
        if (!wsUrl) {
          connectingRef.current = false;
          setIsConnecting(false);
          return;
        }

        connectingRef.current = true;
        intentionalCloseRef.current = false;

        const socket = new WebSocket(wsUrl);
        wsRef.current = socket;

        socket.onopen = () => {
          setIsConnected(true);
          setIsConnecting(false);
          connectingRef.current = false;
          reconnectAttemptRef.current = 0;

          // The first launch waits for the server's preferences under way: the one-time reset of
          // an inherited "skip permissions" decides its flag. Nothing under way: no delay.
          const scheduleInit = () => window.setTimeout(() => {
            const currentTerminal = terminalRef.current;
            const currentFitAddon = fitAddonRef.current;
            const currentProject = selectedProjectRef.current;
            if (!currentTerminal || !currentFitAddon || !currentProject) {
              return;
            }

            // A hidden or unmeasured container would fit to 0 columns. Skip the
            // fit then; the show transition fits and sends a resize later.
            const container = terminalContainerRef?.current;
            const isHidden =
              isVisibleRef?.current === false ||
              (container != null && (container.clientWidth === 0 || container.clientHeight === 0));
            if (!isHidden) {
              currentFitAddon.fit();
            }
            const hasSaneSize =
              currentTerminal.cols >= MIN_INIT_COLS && currentTerminal.rows >= MIN_INIT_ROWS;
            const initCols = hasSaneSize ? currentTerminal.cols : DEFAULT_INIT_COLS;
            const initRows = hasSaneSize ? currentTerminal.rows : DEFAULT_INIT_ROWS;
            const forceRestart = forceRestartOnInitRef.current;
            forceRestartOnInitRef.current = false;

            sendSocketMessage(socket, {
              type: 'init',
              projectPath: currentProject.fullPath || currentProject.path || '',
              sessionId: isPlainShellRef.current ? null : selectedSessionRef.current?.id || null,
              hasSession: isPlainShellRef.current ? false : Boolean(selectedSessionRef.current),
              provider: isPlainShellRef.current ? 'plain-shell' : (selectedSessionRef.current?.__provider || readSelectedProvider()),
              cols: initCols,
              rows: initRows,
              initialCommand: initialCommandRef.current,
              isPlainShell: isPlainShellRef.current,
              role,
              forceRestart,
              // Launch-time flag: bypass mode can only join the CLI's
              // shift+tab cycle when claude starts with it.
              bypassPermissions: bypassPermissionsRef.current,
              // Launch-time too: a CLI picks its colours when it starts.
              colorScheme: isDarkModeRef.current ? 'dark' : 'light',
            });
          }, TERMINAL_INIT_DELAY_MS);
          const hydration = pendingUserPreferencesHydration();
          if (hydration) {
            void hydration.then(scheduleInit, scheduleInit);
          } else {
            scheduleInit();
          }
        };

        socket.onmessage = (event) => {
          const rawPayload = typeof event.data === 'string' ? event.data : String(event.data ?? '');
          handleSocketMessage(rawPayload);
        };

        socket.onclose = () => {
          setIsConnected(false);
          setIsPtyLive(false);
          setIsConnecting(false);
          setClaudeLaunchColorScheme(null);
          setRunningMode(null);
          connectingRef.current = false;
          clearTerminalScreen();
          if (intentionalCloseRef.current) {
            intentionalCloseRef.current = false;
          } else {
            scheduleReconnect();
          }
        };

        socket.onerror = () => {
          setIsConnected(false);
          setIsPtyLive(false);
          setIsConnecting(false);
          connectingRef.current = false;
          if (!intentionalCloseRef.current) scheduleReconnect();
        };
      } catch {
        setIsConnected(false);
        setIsConnecting(false);
        connectingRef.current = false;
        forceRestartOnInitRef.current = false;
      }
    },
    [
      bypassPermissionsRef,
      clearTerminalScreen,
      fitAddonRef,
      handleSocketMessage,
      initialCommandRef,
      isConnected,
      isConnecting,
      isDarkModeRef,
      isPlainShellRef,
      role,
      isVisibleRef,
      scheduleReconnect,
      selectedProjectRef,
      selectedSessionRef,
      setRunningMode,
      terminalContainerRef,
      terminalRef,
      wsRef,
    ],
  );

  const connectToShell = useCallback((options?: { forceRestart?: boolean }) => {
    if (!isInitialized || isConnected || isConnecting || connectingRef.current) {
      return;
    }

    forceRestartOnInitRef.current = Boolean(options?.forceRestart);
    suppressAutoConnectRef.current = false;
    // Asked for now (a send, a restart): no backoff wait in between.
    cancelReconnectWait();
    connectingRef.current = true;
    setIsConnecting(true);
    connectWebSocket(true);
  }, [cancelReconnectWait, connectWebSocket, isConnected, isConnecting, isInitialized]);

  const disconnectFromShell = useCallback((options?: { suppressAutoConnect?: boolean }) => {
    if (options?.suppressAutoConnect) {
      suppressAutoConnectRef.current = true;
    }

    intentionalCloseRef.current = true;
    cancelReconnectWait();
    closeSocket();
    clearTerminalScreen();
    setIsConnected(false);
    setIsPtyLive(false);
    setIsConnecting(false);
    setClaudeLaunchColorScheme(null);
    setRunningMode(null);
    connectingRef.current = false;
    forceRestartOnInitRef.current = false;
  }, [cancelReconnectWait, clearTerminalScreen, closeSocket, setRunningMode]);

  useEffect(() => {
    if (
      !autoConnect ||
      suppressAutoConnectRef.current ||
      isWaitingToReconnect ||
      !isInitialized ||
      isConnecting ||
      isConnected
    ) {
      return;
    }

    connectToShell();
  }, [autoConnect, connectToShell, isConnected, isConnecting, isInitialized, isWaitingToReconnect]);

  return {
    isConnected,
    isPtyLive,
    isConnecting,
    claudeLaunchColorScheme,
    launchBypassPermissions,
    closeSocket,
    connectToShell,
    disconnectFromShell,
  };
}
