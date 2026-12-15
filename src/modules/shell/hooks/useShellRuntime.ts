import { useCallback, useEffect, useRef } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import type { FitAddon } from '@xterm/addon-fit';
import type { Terminal } from '@xterm/xterm';

import { useTheme } from '@/shared/context/ThemeContext';
import type { Project, ProjectSession } from '@/shared/types';
import { useShellConnection } from '@/modules/shell/hooks/useShellConnection';
import { useShellTerminal } from '@/modules/shell/hooks/useShellTerminal';
import type { ShellClientRole } from '@/modules/shell/utils/socket';

type UseShellRuntimeOptions = {
  selectedProject: Project | null | undefined;
  selectedSession: ProjectSession | null | undefined;
  initialCommand: string | null | undefined;
  isPlainShell: boolean;
  bypassPermissions: boolean;
  minimal: boolean;
  autoConnect: boolean;
  isRestarting: boolean;
  role?: ShellClientRole;
  isVisible?: boolean;
  onProcessComplete?: ((exitCode: number) => void) | null;
  onOutputRef?: MutableRefObject<(() => void) | null>;
};

type UseShellRuntimeResult = {
  terminalContainerRef: RefObject<HTMLDivElement>;
  terminalRef: MutableRefObject<Terminal | null>;
  wsRef: MutableRefObject<WebSocket | null>;
  isConnected: boolean;
  /** A process is running in the pty, so input written to it is read. */
  isPtyLive: boolean;
  isInitialized: boolean;
  isConnecting: boolean;
  // A live Claude CLI was launched in the other theme and keeps those colours
  // until it is restarted.
  isClaudeThemeOutdated: boolean;
  /** The mode the claude in the pty runs in, as the server says; null until it has. */
  launchBypassPermissions: boolean | null;
  connectToShell: (options?: { forceRestart?: boolean }) => void;
  disconnectFromShell: (options?: { suppressAutoConnect?: boolean }) => void;
};

export function useShellRuntime({
  selectedProject,
  selectedSession,
  initialCommand,
  isPlainShell,
  bypassPermissions,
  minimal,
  autoConnect,
  isRestarting,
  role,
  isVisible = true,
  onProcessComplete,
  onOutputRef,
}: UseShellRuntimeOptions): UseShellRuntimeResult {
  const { isDarkMode } = useTheme();
  const terminalContainerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  // A ref, not a dependency: the connection must not reconnect on a visibility change.
  const isVisibleRef = useRef(isVisible);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const selectedProjectRef = useRef(selectedProject);
  const selectedSessionRef = useRef(selectedSession);
  const initialCommandRef = useRef(initialCommand);
  const isPlainShellRef = useRef(isPlainShell);
  const bypassPermissionsRef = useRef(bypassPermissions);
  const isDarkModeRef = useRef(isDarkMode);
  const onProcessCompleteRef = useRef(onProcessComplete);
  const lastSessionIdRef = useRef<string | null>(selectedSession?.id ?? null);

  // Keep mutable values in refs so websocket handlers always read current data.
  useEffect(() => {
    selectedProjectRef.current = selectedProject;
    selectedSessionRef.current = selectedSession;
    initialCommandRef.current = initialCommand;
    isPlainShellRef.current = isPlainShell;
    bypassPermissionsRef.current = bypassPermissions;
    isDarkModeRef.current = isDarkMode;
    onProcessCompleteRef.current = onProcessComplete;
    isVisibleRef.current = isVisible;
  }, [isVisible, selectedProject, selectedSession, initialCommand, isPlainShell, bypassPermissions, isDarkMode, onProcessComplete]);

  const closeSocket = useCallback(() => {
    const activeSocket = wsRef.current;
    if (!activeSocket) {
      return;
    }

    if (
      activeSocket.readyState === WebSocket.OPEN ||
      activeSocket.readyState === WebSocket.CONNECTING
    ) {
      activeSocket.close();
    }

    wsRef.current = null;
  }, []);

  const { isInitialized, clearTerminalScreen, disposeTerminal } = useShellTerminal({
    terminalContainerRef,
    terminalRef,
    fitAddonRef,
    wsRef,
    selectedProject,
    minimal,
    isRestarting,
    closeSocket,
    role,
    isVisible,
    isPlainShellRef,
  });

  const {
    isConnected,
    isPtyLive,
    isConnecting,
    claudeLaunchColorScheme,
    launchBypassPermissions,
    connectToShell,
    disconnectFromShell,
  } = useShellConnection({
    wsRef,
    terminalRef,
    fitAddonRef,
    terminalContainerRef,
    isVisibleRef,
    selectedProjectRef,
    selectedSessionRef,
    initialCommandRef,
    isPlainShellRef,
    role,
    bypassPermissionsRef,
    isDarkModeRef,
    onProcessCompleteRef,
    isInitialized,
    autoConnect,
    closeSocket,
    clearTerminalScreen,
    onOutputRef,
  });

  const isClaudeThemeOutdated =
    isConnected &&
    claudeLaunchColorScheme !== null &&
    claudeLaunchColorScheme !== (isDarkMode ? 'dark' : 'light');

  useEffect(() => {
    if (!isRestarting) {
      return;
    }

    disconnectFromShell({ suppressAutoConnect: true });
    disposeTerminal();
  }, [disconnectFromShell, disposeTerminal, isRestarting]);

  useEffect(() => {
    if (selectedProject) {
      return;
    }

    disconnectFromShell();
    disposeTerminal();
  }, [disconnectFromShell, disposeTerminal, selectedProject]);

  useEffect(() => {
    const currentSessionId = selectedSession?.id ?? null;
    if (lastSessionIdRef.current !== currentSessionId && isInitialized) {
      disconnectFromShell();
    }

    lastSessionIdRef.current = currentSessionId;
  }, [disconnectFromShell, isInitialized, selectedSession?.id]);

  return {
    terminalContainerRef,
    terminalRef,
    wsRef,
    isConnected,
    isPtyLive,
    isInitialized,
    isConnecting,
    isClaudeThemeOutdated,
    launchBypassPermissions,
    connectToShell,
    disconnectFromShell,
  };
}
