import type { TuiMouseAction } from '@/shared/types';
import { IS_PLATFORM } from '@/shared/utils';
import { getStoredAuthToken } from '@/shared/authToken';

// 'bridge' only writes input (the chat's hidden Shell) and never sets the pty size;
// 'panel' is a visible terminal whose size the pty follows. Servers treat a missing
// role as 'panel'.
export type ShellClientRole = 'bridge' | 'panel';

type ShellInitMessage = {
  type: 'init';
  projectPath: string;
  sessionId: string | null;
  hasSession: boolean;
  provider: string;
  cols: number;
  rows: number;
  initialCommand: string | null | undefined;
  isPlainShell: boolean;
  role?: ShellClientRole;
  forceRestart?: boolean;
  bypassPermissions?: boolean;
  // The app theme at launch, so the server can start a CLI in the colour scheme
  // the terminal is painted in.
  colorScheme?: 'light' | 'dark';
};

type ShellResizeMessage = {
  type: 'resize';
  cols: number;
  rows: number;
  role?: ShellClientRole;
};

type ShellInputMessage = {
  type: 'input';
  data: string;
  /** Asks the server to acknowledge the write (`input_ack`) or refuse it (`input_error`) under this id. */
  id?: string;
};

/** Asks for the `tui_state` of the terminal now; later changes come on their own. */
type ShellTuiStateRequest = { type: 'tui_state_request' };

/** Chooses an option of the dialog on the terminal's screen; answered by `tui_dialog_answered` with the same id. */
type ShellTuiDialogAnswer = {
  type: 'tui_dialog_answer';
  id: string;
  dialogId: string;
  optionIndex: number | null;
};

/** Presses or scrolls a cell of the terminal's screen, for what the mods draw there. */
type ShellTuiMouse = { type: 'tui_mouse'; col: number; row: number; action: TuiMouseAction };

type ShellOutgoingMessage =
  | ShellInitMessage
  | ShellResizeMessage
  | ShellInputMessage
  | ShellTuiStateRequest
  | ShellTuiDialogAnswer
  | ShellTuiMouse;

type ShellIncomingMessage =
  | { type: 'output'; data: string }
  // Sent instead of starting a PTY when the project path or session id is
  // rejected, so this is the only signal that the terminal will never start.
  | { type: 'error'; message?: string }
  | { type: 'auth_url'; url?: string }
  // The app theme the Claude CLI in the pty was launched for. A running CLI
  // keeps those colours, including one a reconnect reattaches to.
  | { type: 'claude_theme'; colorScheme?: string }
  // The size the terminal has for every device showing it: the largest screen's.
  | { type: 'pty_size'; cols: number; rows: number }
  | { type: string; [key: string]: unknown };

export function getShellWebSocketUrl(): string | null {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';

  if (IS_PLATFORM) {
    return `${protocol}//${window.location.host}/shell`;
  }

  const token = getStoredAuthToken();
  if (!token) {
    console.error('No authentication token found for Shell WebSocket connection');
    return null;
  }

  return `${protocol}//${window.location.host}/shell?token=${encodeURIComponent(token)}`;
}

export function parseShellMessage(payload: string): ShellIncomingMessage | null {
  try {
    return JSON.parse(payload) as ShellIncomingMessage;
  } catch {
    return null;
  }
}

export function sendSocketMessage(ws: WebSocket | null, message: ShellOutgoingMessage): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}
