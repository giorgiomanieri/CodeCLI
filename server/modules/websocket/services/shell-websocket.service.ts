import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import pty, { type IPty } from 'node-pty';
import { WebSocket, type RawData } from 'ws';

import { resolveCodexCommandLine } from '@/modules/providers/index.js';
import { appDataDir } from '@/shared/app-identity.js';
import { parseIncomingJsonObject, resolveClaudeConfigDir, resolveClaudeGlobalConfigPath, stripAnsiSequences } from '@/shared/utils.js';

import { createTuiDialogTracker, type TuiDialogTracker } from './tui-dialog.js';
import type { TuiState } from '@/shared/types.js';
import { answerTuiDialog, createTuiScreen, type TuiScreen } from './tui-screen.js';

type ShellIncomingMessage = {
  type?: string;
  data?: string;
  cols?: number;
  rows?: number;
  projectPath?: string;
  sessionId?: string;
  hasSession?: boolean;
  role?: string;
  /** On an input from the chat bridge: the id the server acknowledges or refuses the write under. */
  id?: string;
  /** On a `tui_dialog_answer`: the dialog answered, and the index of the chosen option (null: just Enter). */
  dialogId?: string;
  optionIndex?: number | null;
  /** On a `tui_mouse`: the cell of the screen and what the mouse does there. */
  col?: number;
  row?: number;
  action?: string;
  provider?: string;
  initialCommand?: string;
  isPlainShell?: boolean;
  forceRestart?: boolean;
  bypassPermissions?: boolean;
  colorScheme?: string;
};

type ShellColorScheme = 'light' | 'dark';

// A 'bridge' client only writes input (the chat's hidden Shell) and never owns the
// pty size; a 'panel' client is a visible terminal whose size is the pty's size.
type ShellClientRole = 'bridge' | 'panel';

// Claude Code seats the pane of a mod beside the conversation from 144 columns on.
const BRIDGE_DEFAULT_COLS = 180;
const BRIDGE_DEFAULT_ROWS = 45;

type PtySessionEntry = {
  pty: IPty;
  // Every browser attached to this pty (PC and phone share one pty per session).
  clients: Set<WebSocket>;
  buffer: string[];
  timeoutId: NodeJS.Timeout | null;
  // When the pty last showed signs of life (ms since the epoch): its latest
  // output, or the moment its client detached if that came later. A detached
  // pty is only ended once it has been quiet for the whole timeout.
  lastActivityAt: number;
  projectPath: string;
  sessionId: string | null;
  // The app theme a Claude CLI in this pty was launched for; null for any other
  // program. A running CLI keeps its launch-time colours, so a reattaching
  // client needs this, not its own current theme, to know if they differ.
  claudeColorScheme: ShellColorScheme | null;
  // Whether the TUI shows a selection dialog, read from its output: see tui-dialog.ts.
  tuiDialog: TuiDialogTracker;
  // The rendered screen of a Claude terminal, whose dialogs the chat shows; null for any other program.
  tuiScreen: TuiScreen | null;
  // The size the pty has now.
  size: { cols: number; rows: number };
  // Whether the program in this pty was launched with --dangerously-skip-permissions: the mode
  // it runs in, whatever a client that attaches later would launch with.
  bypassPermissions: boolean;
};

const ptySessionsMap = new Map<string, PtySessionEntry>();
// How long a detached pty may go without output before it is ended.
const PTY_SESSION_TIMEOUT = 30 * 60 * 1000;
const SHELL_URL_PARSE_BUFFER_LIMIT = 32768;
const TRAILING_URL_PUNCTUATION_REGEX = /[)\]}>.,;:!?]+$/;

function normalizeDetectedUrl(url: string): string | null {
  const cleanedUrl = url.trim().replace(TRAILING_URL_PUNCTUATION_REGEX, '');
  if (!cleanedUrl) {
    return null;
  }

  try {
    const parsedUrl = new URL(cleanedUrl);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return null;
    }
    return parsedUrl.toString();
  } catch {
    return null;
  }
}

function extractUrlsFromText(value: string): string[] {
  const directMatches = value.match(/https?:\/\/[^\s<>"'`\\\x1b\x07]+/gi) ?? [];

  // Terminal width can split a URL across lines, so valid URL characters on
  // immediately following lines are joined before the URL is validated.
  const wrappedMatches: string[] = [];
  const urlContinuationPattern = /^[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+$/;
  const lines = value.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex].trim();
    const startMatch = line.match(/https?:\/\/[^\s<>"'`\\\x1b\x07]+/i);
    if (!startMatch) {
      continue;
    }

    let combinedUrl = startMatch[0];
    let continuationIndex = lineIndex + 1;
    while (continuationIndex < lines.length) {
      const continuation = lines[continuationIndex].trim();
      if (!continuation || !urlContinuationPattern.test(continuation)) {
        break;
      }
      combinedUrl += continuation;
      continuationIndex += 1;
    }

    wrappedMatches.push(combinedUrl);
  }

  return Array.from(new Set([...directMatches, ...wrappedMatches]));
}

/**
 * Tells the client which app theme the Claude CLI in its pty was launched for,
 * so the Shell can suggest a restart once the app theme no longer matches it.
 * Clients that predate this frame ignore unknown frame types.
 */
function sendClaudeColorScheme(ws: WebSocket, colorScheme: ShellColorScheme | null): void {
  if (colorScheme && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'claude_theme', colorScheme }));
  }
}

/**
 * Tells the client how the program in its pty runs: whether it was launched with
 * --dangerously-skip-permissions. Sent on every attach, since a reattach finds a pty that may have
 * been launched by another client with another wish.
 */
function sendShellState(ws: WebSocket, bypassPermissions: boolean): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'shell_state', bypassPermissions }));
  }
}

function shouldAutoOpenUrlFromOutput(value: string): boolean {
  const normalizedOutput = value.toLowerCase();
  return (
    normalizedOutput.includes("browser didn't open") ||
    normalizedOutput.includes('open this url') ||
    normalizedOutput.includes('continue in your browser') ||
    normalizedOutput.includes('press enter to open') ||
    normalizedOutput.includes('open_url:')
  );
}

type ShellWebSocketDependencies = {
  resolveProviderSessionId: (
    sessionId: string,
    provider: string,
  ) => string | null | undefined;
  spawnPty?: typeof pty.spawn;
  /** Program and arguments that start Codex; tests replace the real resolver. */
  resolveCodexCommandLine?: () => string[] | null;
  /**
   * Whether Claude already wrote a transcript for this session id. Without it
   * a Claude session is always resumed, as before preassigned ids existed.
   */
  transcriptExists?: (providerSessionId: string, projectPath: string) => boolean;
  /** Called with the app session id when a terminal's process exits. */
  onPtyExit?: (sessionId: string | null) => void;
  /** The id of the new session a failed resume falls back to; tests fix it. */
  createSessionId?: () => string;
  /** How long a detached, idle pty lives on; null keeps it until the person ends it. Default PTY_SESSION_TIMEOUT. */
  getIdleCloseMs?: () => number | null;
  /** Whether the session's agent, a subagent or a background task is still at work: its pty is then never ended on its own. */
  isSessionBusy?: (appSessionId: string | null, projectPath: string) => boolean;
  /** Called when a terminal of `appSessionId` resumes with a fallback to `fallbackSessionId`. */
  onResumeFallbackPlanned?: (appSessionId: string, fallbackSessionId: string) => void;
  /** Whether a hook request (a card in the chat) is open for the session: the chat then answers it, not the TUI. */
  hasOpenHookRequest?: (appSessionId: string | null) => boolean;
  /** The `--mcp-config` file that gives Claude the nested-sessions tool; null launches it without. */
  getMcpConfigPath?: () => string | null;
  /** The file added to Claude's system prompt, which tells it to keep the list of activities the chat shows; null launches it without. */
  getSystemPromptPath?: (appSessionId: string | null) => string | null;
  /** The `env` settings chosen by the app (Code Mode, task tools); null leaves them to Claude's own configuration. */
  getClaudeSettingsEnv?: (appSessionId: string | null) => Record<string, string> | null;
};

/**
 * Names the app session in the environment of the Claude terminal, so its hooks
 * report it (hook-cli.ts APP_SESSION_ID_ENV) even when Claude runs under an id
 * the app does not know: after `/clear`, or when a resume fell back to a new
 * session.
 */
const APP_SESSION_ID_ENV = 'CODECLI_APP_SESSION_ID';

// `claude --session-id` takes only a UUID; any other stored id is resumed.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Looks for `<providerSessionId>.jsonl` under `<claudeHome>/projects`: first in
 * the folder Claude derives from the project path, then in every other one,
 * since Claude shortens long folder names and a session may have been started
 * from another directory.
 */
export function claudeTranscriptExists(
  providerSessionId: string,
  projectPath: string,
  claudeHome: string = resolveClaudeConfigDir(),
): boolean {
  const projectsRoot = path.join(claudeHome, 'projects');
  const fileName = `${providerSessionId}.jsonl`;
  const encodedFolder = projectPath.replace(/[^a-zA-Z0-9]/g, '-');
  if (fs.existsSync(path.join(projectsRoot, encodedFolder, fileName))) {
    return true;
  }

  let folders: fs.Dirent[];
  try {
    folders = fs.readdirSync(projectsRoot, { withFileTypes: true });
  } catch {
    return false;
  }
  return folders.some(
    (folder) => folder.isDirectory() && fs.existsSync(path.join(projectsRoot, folder.name, fileName)),
  );
}

/**
 * Reads a string field from untyped payloads and falls back when absent.
 */
function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * Reads a boolean field from untyped payloads and falls back when absent.
 */
function readBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Reads a finite number field from untyped payloads and falls back when absent.
 */
function readNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Reads the app theme the Shell tab is painted in. Older clients send none and
 * anything unexpected is ignored, which keeps the launch exactly as before.
 */
function readColorScheme(value: unknown): ShellColorScheme | null {
  return value === 'light' || value === 'dark' ? value : null;
}

function readClientRole(value: unknown, fallback: ShellClientRole): ShellClientRole {
  return value === 'bridge' || value === 'panel' ? value : fallback;
}

/**
 * Parses incoming websocket shell messages and keeps processing safe when
 * malformed payloads are received.
 */
function parseShellMessage(rawMessage: RawData): ShellIncomingMessage | null {
  const payload = parseIncomingJsonObject(rawMessage);
  if (!payload) {
    return null;
  }

  return payload as ShellIncomingMessage;
}

const SAFE_SESSION_ID_PATTERN = /^[a-zA-Z0-9_.\-:]+$/;

function resolveResumeSessionId(
  message: ShellIncomingMessage,
  dependencies: ShellWebSocketDependencies
): string {
  const hasSession = readBoolean(message.hasSession);
  const sessionId = readString(message.sessionId);
  const provider = readString(message.provider, 'claude');

  if (!hasSession || !sessionId) {
    return '';
  }

  let resumeSessionId: string | null | undefined;
  try {
    resumeSessionId = dependencies.resolveProviderSessionId(sessionId, provider);
  } catch (error) {
    console.error('Failed to resolve provider session ID:', error);
    resumeSessionId = undefined;
  }

  const resolvedSessionId = resumeSessionId === undefined ? sessionId : resumeSessionId;
  if (!resolvedSessionId || !SAFE_SESSION_ID_PATTERN.test(resolvedSessionId)) {
    return '';
  }

  return resolvedSessionId;
}

type ShellLaunch = {
  command: string;
  /**
   * Whether the command starts a Claude CLI that paints in the app's colour
   * scheme, so a later theme toggle can be applied by restarting it.
   */
  claudeFollowsAppTheme: boolean;
  /** The Claude session id a `--resume` falls back to when it fails. */
  fallbackSessionId?: string;
};

/**
 * Resolves provider command line for plain shell and agent-backed shell modes.
 */
function buildShellCommand(
  message: ShellIncomingMessage,
  dependencies: ShellWebSocketDependencies,
  projectPath: string
): ShellLaunch {
  const hasSession = readBoolean(message.hasSession);
  const initialCommand = readString(message.initialCommand);
  const provider = readString(message.provider, 'claude');
  const resumeSessionId = resolveResumeSessionId(message, dependencies);
  const isPlainShell =
    readBoolean(message.isPlainShell) ||
    (!!initialCommand && !hasSession) ||
    provider === 'plain-shell';

  const otherProgram = (command: string): ShellLaunch => ({ command, claudeFollowsAppTheme: false });

  // The install chats run, by path: `npm run` puts CloudCLI's own
  // node_modules/.bin first on the PATH this shell inherits, where a bare
  // `codex` is the bundled CLI even when the user's own is newer. The desktop
  // app has no such PATH: there a bare `codex` may not be found at all.
  const codexProgram = (): string => {
    const commandLine = (dependencies.resolveCodexCommandLine ?? resolveCodexCommandLine)();
    if (!commandLine) {
      return 'codex';
    }
    const program = commandLine.map(quoteShellArgument).join(' ');
    // PowerShell runs a quoted program only through the call operator.
    return os.platform() === 'win32' ? `& ${program}` : program;
  };

  if (isPlainShell) {
    // The sign-in the settings and the onboarding open.
    return otherProgram(initialCommand.replace(/^codex(?= login\b)/, codexProgram));
  }

  if (provider === 'cursor') {
    if (resumeSessionId) {
      return otherProgram(`cursor-agent --resume="${resumeSessionId}"`);
    }
    return otherProgram('cursor-agent');
  }

  if (provider === 'codex') {
    const codex = codexProgram();
    if (resumeSessionId) {
      if (os.platform() === 'win32') {
        return otherProgram(`${codex} resume "${resumeSessionId}"; if ($LASTEXITCODE -ne 0) { ${codex} }`);
      }
      return otherProgram(`${codex} resume "${resumeSessionId}" || ${codex}`);
    }
    return otherProgram(codex);
  }

  if (provider === 'opencode') {
    if (resumeSessionId) {
      return otherProgram(`opencode --session "${resumeSessionId}"`);
    }
    return otherProgram(initialCommand || 'opencode');
  }

  // Launching with the flag is what unlocks "bypass permissions" in the CLI's
  // shift+tab permission-mode cycle; it cannot be enabled from inside a
  // session started without it.
  const bypassFlag = readBoolean(message.bypassPermissions)
    ? ' --dangerously-skip-permissions'
    : '';
  const theme = buildClaudeSettingsLaunch(
    readColorScheme(message.colorScheme),
    projectPath,
    dependencies.getClaudeSettingsEnv?.(readString(message.sessionId) || null) ?? null,
  );
  // The tool that creates nested sessions; only for a session of the app, which is what it nests under.
  const mcpConfigPath = readString(message.sessionId) ? dependencies.getMcpConfigPath?.() ?? null : null;
  const mcpFlag = mcpConfigPath ? ` --mcp-config ${quoteShellArgument(mcpConfigPath)}` : '';
  const promptPath = dependencies.getSystemPromptPath?.(readString(message.sessionId) || null) ?? null;
  const promptFlag = promptPath ? ` --append-system-prompt-file ${quoteShellArgument(promptPath)}` : '';
  const launchFlags = `${bypassFlag}${theme.flag}${mcpFlag}${promptFlag}`;
  if (
    resumeSessionId &&
    dependencies.transcriptExists &&
    UUID_PATTERN.test(resumeSessionId) &&
    !dependencies.transcriptExists(resumeSessionId, projectPath)
  ) {
    // A session whose id the app chose before Claude ran (a new session started
    // in the terminal): Claude creates it under that id, so the transcript it
    // writes belongs to this pty's session from the start. No fallback, since
    // a bare `claude` would start a session under some other id.
    return {
      command: `claude --session-id "${resumeSessionId}"${launchFlags}`,
      claudeFollowsAppTheme: theme.followsAppTheme,
    };
  }
  if (resumeSessionId) {
    // The fallback gets an id of its own, chosen here, rather than one Claude picks.
    const fallbackSessionId = (dependencies.createSessionId ?? randomUUID)();
    const fallback = `claude --session-id "${fallbackSessionId}"${launchFlags}`;
    const command = os.platform() === 'win32'
      ? `claude --resume "${resumeSessionId}"${launchFlags}; if ($LASTEXITCODE -ne 0) { ${fallback} }`
      : `claude --resume "${resumeSessionId}"${launchFlags} || ${fallback}`;
    return { command, claudeFollowsAppTheme: theme.followsAppTheme, fallbackSessionId };
  }
  if (initialCommand) {
    // A caller's own command (e.g. `claude /login`) is launched as given.
    return otherProgram(initialCommand);
  }
  return { command: `claude${launchFlags}`, claudeFollowsAppTheme: theme.followsAppTheme };
}

// Claude Code's built-in theme ids (the `/theme` picker of CLI 2.1.280). A
// `custom:<slug>` theme is valid too; any other value is ignored by the CLI.
const CLAUDE_THEME_IDS = new Set([
  'auto',
  'dark',
  'light',
  'dark-daltonized',
  'light-daltonized',
  'dark-ansi',
  'light-ansi',
]);

// Dark themes and their light counterparts. A light theme, `auto` (it asks the
// terminal for its background, which xterm answers from the live theme) or a
// custom theme is the user's own choice and is left alone.
const LIGHT_CLAUDE_THEME_BY_DARK_THEME = new Map([
  ['dark', 'light'],
  ['dark-daltonized', 'light-daltonized'],
  ['dark-ansi', 'light-ansi'],
]);

// The CLI refuses settings files over 2 MiB, so a bigger one holds no theme it
// would use. The legacy global config (`~/.claude.json`) is not a settings file
// and can grow to several MB; its cap is only there so a huge file is never
// pulled into the server's memory.
const MAX_CLAUDE_SETTINGS_FILE_BYTES = 2 * 1024 * 1024;
const MAX_CLAUDE_GLOBAL_CONFIG_FILE_BYTES = 64 * 1024 * 1024;

/**
 * Reads a config file only when it is a regular, non-empty file of sane size,
 * else returns null. The project can be a cloned repository whose
 * `.claude/settings.local.json` is a symlink to a FIFO or to a device such as
 * /dev/zero: reading one would stall the server's event loop or exhaust its
 * memory. `statSync` follows the symlink without opening the target. Empty
 * files are skipped too: they hold no theme, and kernel pseudo-files (procfs,
 * tracefs) report a size of 0 even when a read would block.
 */
function readRegularConfigFile(filePath: string, maxBytes = MAX_CLAUDE_SETTINGS_FILE_BYTES): string | null {
  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile() || stats.size === 0 || stats.size > maxBytes) {
      return null;
    }
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Reads the `theme` key of one Claude config file. A missing, unreadable,
 * special (FIFO, device) or unparsable file, or a value the CLI would reject,
 * counts as unset.
 */
function readClaudeThemeFile(filePath: string, maxBytes: number): string | null {
  const text = readRegularConfigFile(filePath, maxBytes);
  if (text === null) {
    return null;
  }
  try {
    const config: unknown = JSON.parse(text);
    const theme = config && typeof config === 'object' ? (config as Record<string, unknown>).theme : undefined;
    if (typeof theme !== 'string') {
      return null;
    }
    return CLAUDE_THEME_IDS.has(theme) || theme.startsWith('custom:') ? theme : null;
  } catch {
    return null;
  }
}

/**
 * Finds the theme Claude Code would start with in `projectPath`, read-only and
 * in the CLI's own order: local, project and user settings, then the legacy
 * global config key, then its "dark" default. Managed settings are not read:
 * they outrank `--settings`, so no flag could change their theme anyway.
 */
function resolveClaudeTheme(projectPath: string): string {
  const configHome = resolveClaudeConfigDir();
  const legacyGlobalConfigPath = path.join(configHome, '.config.json');
  const configFiles: Array<[string, number]> = [
    [path.join(projectPath, '.claude', 'settings.local.json'), MAX_CLAUDE_SETTINGS_FILE_BYTES],
    [path.join(projectPath, '.claude', 'settings.json'), MAX_CLAUDE_SETTINGS_FILE_BYTES],
    [path.join(configHome, 'settings.json'), MAX_CLAUDE_SETTINGS_FILE_BYTES],
    [
      fs.existsSync(legacyGlobalConfigPath)
        ? legacyGlobalConfigPath
        : resolveClaudeGlobalConfigPath(),
      MAX_CLAUDE_GLOBAL_CONFIG_FILE_BYTES,
    ],
  ];

  for (const [filePath, maxBytes] of configFiles) {
    const theme = readClaudeThemeFile(filePath, maxBytes);
    if (theme) {
      return theme;
    }
  }
  return 'dark';
}

let hasLoggedThemeSettingsFileError = false;

/**
 * Returns the settings file `name` holding only `settings`, writing it when it
 * is missing or differs. It lives in the app's own data folder
 * (`~/.codecli`, like the chat assets); the user's Claude config is never
 * written. The write goes through a temp file and a rename, so a CLI starting
 * at the same time never reads half a file. Returns null, and logs once, when
 * the file cannot be written (a read-only home, say): the launch then simply
 * goes ahead without it.
 */
function ensureClaudeSettingsFile(name: string, settings: Record<string, unknown>): string | null {
  const contents = `${JSON.stringify(settings)}\n`;
  let tempPath: string | null = null;
  try {
    const filePath = path.join(appDataDir(), name);
    // Anything but the expected regular file is replaced; the rename never
    // opens what it replaces.
    if (readRegularConfigFile(filePath) !== contents) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      tempPath = `${filePath}.${process.pid}.tmp`;
      fs.writeFileSync(tempPath, contents);
      fs.renameSync(tempPath, filePath);
    }
    return filePath;
  } catch (error) {
    if (tempPath) {
      // Asynchronous and unchecked: cleaning up must not throw into the launch.
      fs.rm(tempPath, { force: true }, () => undefined);
    }
    if (!hasLoggedThemeSettingsFileError) {
      hasLoggedThemeSettingsFileError = true;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`[WARN] Shell: cannot write the Claude settings file, launching without it: ${message}`);
    }
    return null;
  }
}

/**
 * Quotes one argument for the shell that runs the launch command. bash takes
 * everything between single quotes literally, so a `'` closes the quote, adds
 * an escaped one and reopens it. PowerShell (win32) single quotes are literal
 * too, backslashes included; a quote is doubled, and PowerShell also treats
 * the typographic single quotes as quote characters.
 */
function quoteShellArgument(value: string): string {
  if (os.platform() === 'win32') {
    return `'${value.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;
  }
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

type ClaudeThemeLaunch = {
  /** The theme to launch with instead of the user's, or null. */
  theme: string | null;
  /** Whether the CLI will paint in the app's colour scheme. */
  followsAppTheme: boolean;
};

/**
 * Claude Code paints its own colours in its own theme, dark by default, so in
 * a light Shell tab its prompt rows became dark bands. Only a light tab gets a
 * flag, and only when the user's theme is a dark one: it is swapped for the
 * matching light variant. `--settings` applies it to this launch only. It is
 * given a file path rather than inline JSON because PowerShell strips the
 * JSON's double quotes when it passes an argument to a native program.
 *
 * The CLI follows the app theme when it gets that flag, when a dark tab runs a
 * dark theme, and with `auto` (it asks the terminal, which xterm answers from
 * the live theme). A light or custom theme the user chose, or a flag that
 * could not be written, paints the same in either app theme, so restarting
 * after a toggle would change nothing.
 */
function resolveClaudeThemeLaunch(colorScheme: ShellColorScheme | null, projectPath: string): ClaudeThemeLaunch {
  if (!colorScheme) {
    return { theme: null, followsAppTheme: false };
  }
  const userTheme = resolveClaudeTheme(projectPath);
  if (userTheme === 'auto') {
    return { theme: null, followsAppTheme: true };
  }
  const lightTheme = LIGHT_CLAUDE_THEME_BY_DARK_THEME.get(userTheme);
  if (!lightTheme) {
    return { theme: null, followsAppTheme: false };
  }
  return { theme: colorScheme === 'dark' ? null : lightTheme, followsAppTheme: true };
}

/**
 * The one `--settings` flag of a launch: its theme and its environment share a
 * file, named after what it holds so that two launches never fight over one.
 */
function buildClaudeSettingsLaunch(
  colorScheme: ShellColorScheme | null,
  projectPath: string,
  env: Record<string, string> | null,
): { flag: string; followsAppTheme: boolean } {
  const { theme, followsAppTheme } = resolveClaudeThemeLaunch(colorScheme, projectPath);
  if (!theme && !env) {
    return { flag: '', followsAppTheme };
  }
  const name = env
    ? `claude-shell-env-${Object.values(env).join('-')}${theme ? `-theme-${theme}` : ''}.json`
    : `claude-shell-theme-${theme}.json`;
  const settingsPath = ensureClaudeSettingsFile(name, { ...(theme ? { theme } : {}), ...(env ? { env } : {}) });
  return settingsPath
    ? { flag: ` --settings ${quoteShellArgument(settingsPath)}`, followsAppTheme }
    : { flag: '', followsAppTheme: followsAppTheme && !theme };
}

function readEnvValue(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const resolvedKey = Object.keys(env).find((envKey) => envKey.toLowerCase() === key.toLowerCase());
  return resolvedKey ? env[resolvedKey] : undefined;
}

function getPathEnvKey(env: NodeJS.ProcessEnv): string {
  return Object.keys(env).find((key) => key.toLowerCase() === 'path') || 'PATH';
}

function prioritizeUserNpmGlobalBin(env: NodeJS.ProcessEnv): { key: string; value: string | undefined } {
  const pathKey = getPathEnvKey(env);
  const currentPath = env[pathKey];
  if (!currentPath) {
    return { key: pathKey, value: currentPath };
  }

  const delimiter = path.delimiter;
  const pathEntries = currentPath.split(delimiter).filter(Boolean);
  const npmPrefix = readEnvValue(env, 'npm_config_prefix');
  const appData = readEnvValue(env, 'APPDATA');
  const candidates = [
    npmPrefix || '',
    npmPrefix ? path.join(npmPrefix, 'bin') : '',
    appData ? path.join(appData, 'npm') : '',
    path.join(os.homedir(), 'AppData', 'Roaming', 'npm'),
    path.join(os.homedir(), '.npm-global', 'bin'),
  ].filter(Boolean);

  const normalizedPathEntries = pathEntries.map((entry) => os.platform() === 'win32' ? entry.toLowerCase() : entry);
  const preferredEntries = candidates.filter((candidate, index) => {
    const normalizedCandidate = os.platform() === 'win32' ? candidate.toLowerCase() : candidate;
    return (
      candidates.indexOf(candidate) === index &&
      normalizedPathEntries.includes(normalizedCandidate)
    );
  });

  if (preferredEntries.length === 0) {
    return { key: pathKey, value: currentPath };
  }

  const normalizedPreferredEntries = preferredEntries.map((entry) =>
    os.platform() === 'win32' ? entry.toLowerCase() : entry
  );

  const value = [
    ...preferredEntries,
    ...pathEntries.filter((entry) => {
      const normalizedEntry = os.platform() === 'win32' ? entry.toLowerCase() : entry;
      return !normalizedPreferredEntries.includes(normalizedEntry);
    }),
  ].join(delimiter);

  return { key: pathKey, value };
}

/** How often a detached pty is looked at: its agent may start or stop working at any time. */
const PTY_IDLE_CHECK_MS = 60 * 1000;

/**
 * Arms the timer that ends a detached pty once it has been quiet for the idle
 * close time (`getIdleCloseMs`, PTY_SESSION_TIMEOUT when the caller gives
 * none; null never ends it). It ends only when every condition holds: no
 * client on any device, no output, and the session's agent idle with no
 * subagent or background task running (`isSessionBusy`). Any of them broken
 * restarts the countdown. Output does not touch the timer: it only moves
 * `lastActivityAt`, which keeps the per-chunk cost of a busy pty at a single
 * timestamp write; the timer looks again at least once a minute.
 */
function scheduleDetachedPtyCleanup(
  ptySessionKey: string,
  session: PtySessionEntry,
  delayMs: number,
  dependencies: ShellWebSocketDependencies,
): void {
  session.timeoutId = setTimeout(() => {
    // A reconnect may win just as this timer becomes runnable. Re-check the
    // active socket so a queued cleanup can never kill a reattached PTY.
    if (ptySessionsMap.get(ptySessionKey) !== session || session.clients.size > 0) {
      return;
    }
    const rearm = (ms: number) => scheduleDetachedPtyCleanup(ptySessionKey, session, Math.max(1, ms), dependencies);

    const timeoutMs = dependencies.getIdleCloseMs ? dependencies.getIdleCloseMs() : PTY_SESSION_TIMEOUT;
    let busy = false;
    try {
      busy = dependencies.isSessionBusy?.(session.sessionId, session.projectPath) ?? false;
    } catch (error) {
      // Unknown counts as busy: a pty is never ended on a guess.
      console.error('[shell] could not tell whether the session is at work:', error instanceof Error ? error.message : error);
      busy = true;
    }
    if (timeoutMs === null || busy) {
      // Never closed, or at work: the countdown starts again from now.
      session.lastActivityAt = Date.now();
      rearm(PTY_IDLE_CHECK_MS);
      return;
    }

    // Capped at the full timeout so a clock that jumped backwards cannot keep
    // the pty alive for longer than one extra timeout.
    const remainingMs = Math.min(timeoutMs - (Date.now() - session.lastActivityAt), timeoutMs);
    if (remainingMs > 0) {
      rearm(Math.min(remainingMs, PTY_IDLE_CHECK_MS));
      return;
    }

    console.log(
      `[INFO] Ending detached shell session after ${Math.round(timeoutMs / 60000)} minutes without a client or output: project=${session.projectPath} session=${session.sessionId ?? 'default'}`
    );
    session.pty.kill();
    ptySessionsMap.delete(ptySessionKey);
  }, delayMs);
}

/** The sessions whose terminal ends as soon as their agent is idle, by app session id. */
const pendingTerminalEnds = new Map<string, NodeJS.Timeout>();

/**
 * Ends the terminals of one session, so its next message resumes it with the
 * settings chosen meanwhile. At work, it waits until the agent and its
 * subagents are done; `cancelSessionTerminalEnd` takes that back.
 * Returns whether it still has to wait. Used by the claude-mods module through the server.
 */
export function endSessionTerminalWhenIdle(
  appSessionId: string,
  isSessionBusy: (appSessionId: string) => boolean,
  checkMs: number = 2_000,
): { isWaiting: boolean } {
  cancelSessionTerminalEnd(appSessionId);
  const terminals = [...ptySessionsMap.values()].filter((session) => session.sessionId === appSessionId);
  if (terminals.length === 0) return { isWaiting: false };
  if (isSessionBusy(appSessionId)) {
    const timer = setTimeout(() => endSessionTerminalWhenIdle(appSessionId, isSessionBusy, checkMs), checkMs);
    timer.unref();
    pendingTerminalEnds.set(appSessionId, timer);
    return { isWaiting: true };
  }
  // Their exit handler tells the clients and forgets them.
  terminals.forEach((session) => session.pty.kill());
  return { isWaiting: false };
}

/** Leaves a terminal that was still waiting to be ended as it is. */
export function cancelSessionTerminalEnd(appSessionId: string): void {
  clearTimeout(pendingTerminalEnds.get(appSessionId));
  pendingTerminalEnds.delete(appSessionId);
}

/** The app session ids of the terminals that run right now, for the "agents at work" checks. */
export function listLivePtySessionIds(): string[] {
  return [...ptySessionsMap.values()].map((session) => session.sessionId).filter((id): id is string => Boolean(id));
}

/**
 * A hook event of `appSessionId` (a tool started or ended, a prompt, a stop, a permission answered):
 * its terminal is at work or back at its prompt, so no selection dialog waits there any more.
 */
export function noteClaudeHookEvent(appSessionId: string | null): void {
  if (!appSessionId) return;
  for (const session of ptySessionsMap.values()) {
    if (session.sessionId === appSessionId) session.tuiDialog.close();
  }
}

// How long after a change of the screen its state is sent to the chat.
const TUI_STATE_DELAY_MS = 250;

/** The size of each visible terminal, by its socket. A hidden bridge has none. */
const panelSizes = new WeakMap<WebSocket, { cols: number; rows: number }>();

/**
 * Gives the pty the size of the largest screen showing it. A program draws its
 * terminal once, for one size, so every device has to share it: this way
 * opening the session on a phone never changes what the PC shows. Every client
 * is told a new size, and `reporter` (the one that gave its own) the size in
 * any case: a smaller screen scales the picture down.
 */
function applyPanelSize(session: PtySessionEntry, reporter?: WebSocket): void {
  let largest: { cols: number; rows: number } | null = null;
  for (const client of session.clients) {
    const size = panelSizes.get(client);
    if (size && (!largest || size.cols > largest.cols || (size.cols === largest.cols && size.rows > largest.rows))) {
      largest = size;
    }
  }
  // Only hidden bridges are left: back to the size they start a terminal at.
  largest ??= { cols: BRIDGE_DEFAULT_COLS, rows: BRIDGE_DEFAULT_ROWS };
  // The same size again would only make the program repaint on every screen.
  const isNew = session.size.cols !== largest.cols || session.size.rows !== largest.rows;
  if (isNew) {
    session.size = largest;
    session.pty.resize(largest.cols, largest.rows);
    session.tuiScreen?.resize(largest.cols, largest.rows);
  }
  const message = JSON.stringify({ type: 'pty_size', ...largest });
  for (const client of isNew ? session.clients : reporter ? [reporter] : []) {
    if (client.readyState === WebSocket.OPEN) client.send(message);
  }
}

/**
 * Tells a client what the Claude terminal shows: a dialog to answer, or the prompt ready for a
 * message. Any other program is not read, so it always counts as ready.
 */
function sendTuiState(client: WebSocket, session: PtySessionEntry): void {
  if (client.readyState !== WebSocket.OPEN) return;
  const state: TuiState = session.tuiScreen?.state() ?? { ready: true, dialog: null };
  client.send(JSON.stringify({ type: 'tui_state', ...state }));
}

// How often, at most, what the mods draw is read and sent: their clocks and counters never stop.
const TUI_MODS_DELAY_MS = 400;
/** The chats that show what the mods draw, each with the last `tui_mods` it was sent. */
const tuiModsSent = new WeakMap<WebSocket, string>();

function sendTuiMods(session: PtySessionEntry): void {
  const watchers = [...session.clients].filter((client) => tuiModsSent.has(client) && client.readyState === WebSocket.OPEN);
  if (watchers.length === 0) return;
  const message = JSON.stringify({ type: 'tui_mods', mods: session.tuiScreen?.mods() ?? { pane: null, bands: null } });
  for (const client of watchers) {
    if (tuiModsSent.get(client) === message) continue;
    tuiModsSent.set(client, message);
    client.send(message);
  }
}

// The pty each socket was last attached to, and the dead pty whose end it
// was already told about: a dead pty is announced once, not on every input.
const lastPtyOf = new WeakMap<WebSocket, IPty>();
const endNoticedFor = new WeakMap<WebSocket, IPty | 'none'>();

function rememberAttachedPty(client: WebSocket, attachedPty: IPty): void {
  lastPtyOf.set(client, attachedPty);
  endNoticedFor.delete(client);
}

/** The pty a socket is attached to right now, if one runs. */
function livePtyOf(ptySessionKey: string | null, ws: WebSocket): IPty | null {
  const session = ptySessionKey ? ptySessionsMap.get(ptySessionKey) : undefined;
  return session && session.clients.has(ws) ? session.pty : null;
}

/**
 * Tells a client that no process reads its input any more, in the same words
 * as a real exit, so the client's liveness check (useShellConnection) sees it.
 */
function sendPtyEndedNotice(client: WebSocket, exitCode: number): void {
  if (client.readyState !== WebSocket.OPEN) {
    return;
  }
  client.send(
    JSON.stringify({
      type: 'output',
      data: `\r\n\x1b[33mProcess exited with code ${exitCode}\x1b[0m\r\n`,
    })
  );
}

/**
 * Used by this module's websocket gateway to connect the standalone Shell UI
 * to a retained PTY while keeping process lifecycle ownership on the server.
 */
export function handleShellConnection(
  ws: WebSocket,
  dependencies: ShellWebSocketDependencies
): void {
  console.log('[INFO] Shell websocket connected');

  let shellProcess: IPty | null = null;
  let clientRole: ShellClientRole = 'panel';
  let ptySessionKey: string | null = null;
  let urlDetectionBuffer = '';
  const announcedAuthUrls = new Set<string>();

  ws.on('message', async (rawMessage) => {
    try {
      const data = parseShellMessage(rawMessage);
      if (!data?.type) {
        throw new Error('Invalid websocket payload');
      }

      if (data.type === 'init') {
        const projectPath = readString(data.projectPath, process.cwd());
        const sessionId = readString(data.sessionId) || null;
        const hasSession = readBoolean(data.hasSession);
        const provider = readString(data.provider, 'claude');
        const initialCommand = readString(data.initialCommand);
        const forceRestart = readBoolean(data.forceRestart);
        const colorScheme = readColorScheme(data.colorScheme);
        clientRole = readClientRole(data.role, 'panel');
        const isPlainShell =
          readBoolean(data.isPlainShell) ||
          (!!initialCommand && !hasSession) ||
          provider === 'plain-shell';

        urlDetectionBuffer = '';
        announcedAuthUrls.clear();

        const isLoginCommand =
          !!initialCommand &&
          (initialCommand.includes('setup-token') ||
            initialCommand.includes('cursor-agent login') ||
            initialCommand.startsWith('codex login') ||
            initialCommand.includes('auth login'));

        const commandSuffix =
          isPlainShell && initialCommand
            ? `_cmd_${Buffer.from(initialCommand).toString('base64').slice(0, 16)}`
            : '';
        ptySessionKey = `${projectPath}_${sessionId ?? 'default'}${commandSuffix}`;

        // Clients of a pty killed for a restart (the chat bridge, another
        // device's panel) move to the new pty, so what they write next reaches
        // it instead of the dead one.
        const carriedClients = new Set<WebSocket>();
        if (isLoginCommand || forceRestart) {
          const oldSession = ptySessionsMap.get(ptySessionKey);
          if (oldSession) {
            if (oldSession.timeoutId) {
              clearTimeout(oldSession.timeoutId);
            }
            ptySessionsMap.delete(ptySessionKey);
            oldSession.pty.kill();
            oldSession.clients.forEach((client) => {
              if (client !== ws && client.readyState === WebSocket.OPEN) {
                carriedClients.add(client);
              }
            });
            // Its own exit handler skips a pty that is no longer in the map.
            dependencies.onPtyExit?.(oldSession.sessionId);
          }
        }
        const releaseCarriedClients = () => {
          carriedClients.forEach((client) => sendPtyEndedNotice(client, 1));
          carriedClients.clear();
        };

        const existingSession =
          isLoginCommand || forceRestart ? null : ptySessionsMap.get(ptySessionKey);
        if (existingSession) {
          shellProcess = existingSession.pty;
          if (existingSession.timeoutId) {
            clearTimeout(existingSession.timeoutId);
            existingSession.timeoutId = null;
          }

          // A screen that joins a running terminal counts from now on: without its size here, the
          // next device to report one (a phone) would shrink the terminal on this screen too.
          // Before the replay, which has to be drawn at the size it was written for.
          existingSession.clients.add(ws);
          if (clientRole === 'panel') {
            panelSizes.set(ws, { cols: readNumber(data.cols, 80), rows: readNumber(data.rows, 24) });
            applyPanelSize(existingSession, ws);
          }

          ws.send(
            JSON.stringify({
              type: 'output',
              data: '\x1b[36m[Reconnected to existing session]\x1b[0m\r\n',
            })
          );

          if (existingSession.buffer.length > 0) {
            existingSession.buffer.forEach((bufferedData) => {
              ws.send(
                JSON.stringify({
                  type: 'output',
                  data: bufferedData,
                })
              );
            });
          }

          rememberAttachedPty(ws, existingSession.pty);
          sendClaudeColorScheme(ws, existingSession.claudeColorScheme);
          sendShellState(ws, existingSession.bypassPermissions);
          return;
        }

        const resolvedProjectPath = path.resolve(projectPath);
        try {
          const stats = fs.statSync(resolvedProjectPath);
          if (!stats.isDirectory()) {
            throw new Error('Not a directory');
          }
        } catch {
          releaseCarriedClients();
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid project path' }));
          return;
        }

        const safeSessionIdPattern = /^[a-zA-Z0-9_.\-:]+$/;
        if (sessionId && !safeSessionIdPattern.test(sessionId)) {
          releaseCarriedClients();
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid session ID' }));
          return;
        }

        const { command: shellCommand, claudeFollowsAppTheme, fallbackSessionId } = buildShellCommand(
          data,
          dependencies,
          resolvedProjectPath,
        );
        if (fallbackSessionId && sessionId) {
          // The hooks of that new id may then speak for this session; any other
          // new id carrying its app id is a claude started inside it.
          dependencies.onResumeFallbackPlanned?.(sessionId, fallbackSessionId);
        }
        const resumeSessionId = resolveResumeSessionId(data, dependencies);
        const claudeColorScheme = claudeFollowsAppTheme ? colorScheme : null;
        const shell = os.platform() === 'win32' ? 'powershell.exe' : 'bash';
        const shellArgs =
          os.platform() === 'win32' ? ['-Command', shellCommand] : ['-c', shellCommand];
        const termCols =
          clientRole === 'bridge' ? BRIDGE_DEFAULT_COLS : readNumber(data.cols, 80);
        const termRows =
          clientRole === 'bridge' ? BRIDGE_DEFAULT_ROWS : readNumber(data.rows, 24);
        const prioritizedPath = prioritizeUserNpmGlobalBin(process.env);
        const ptyEnv: Record<string, string | undefined> = {
          ...process.env,
          [prioritizedPath.key]: prioritizedPath.value,
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
          FORCE_COLOR: '3',
          // rxvt's "foreground;background" palette indices (15 = white, 0 = black).
          // Programs that cannot query the terminal (vim, Claude Code's "auto"
          // theme before its OSC 11 reply arrives) read it to pick light or dark.
          ...(colorScheme ? { COLORFGBG: colorScheme === 'light' ? '0;15' : '15;0' } : {}),
        };
        if (!isPlainShell && provider === 'claude' && sessionId) {
          ptyEnv[APP_SESSION_ID_ENV] = sessionId;
        } else {
          delete ptyEnv[APP_SESSION_ID_ENV];
        }

        if (clientRole === 'panel') panelSizes.set(ws, { cols: termCols, rows: termRows });
        const spawnedPty = (dependencies.spawnPty ?? pty.spawn)(shell, shellArgs, {
          name: 'xterm-256color',
          cols: termCols,
          rows: termRows,
          cwd: resolvedProjectPath,
          env: ptyEnv as Record<string, string>,
        });

        shellProcess = spawnedPty;
        const launchedBypassPermissions = shellCommand.includes('--dangerously-skip-permissions');
        const sessionKey = ptySessionKey;
        let tuiStateTimer: NodeJS.Timeout | null = null;
        let tuiModsTimer: NodeJS.Timeout | null = null;
        const tuiScreen = !isPlainShell && provider === 'claude'
          ? createTuiScreen({
            cols: termCols,
            rows: termRows,
            onDraw: () => {
              if (tuiModsTimer) return;
              tuiModsTimer = setTimeout(() => {
                tuiModsTimer = null;
                const session = ptySessionsMap.get(sessionKey);
                if (session?.pty === spawnedPty) sendTuiMods(session);
              }, TUI_MODS_DELAY_MS);
              tuiModsTimer.unref?.();
            },
            // A moment later, so a dialog drawn in several chunks is sent once and whole.
            onChange: () => {
              if (tuiStateTimer) return;
              tuiStateTimer = setTimeout(() => {
                tuiStateTimer = null;
                const session = ptySessionsMap.get(sessionKey);
                if (session?.pty === spawnedPty) session.clients.forEach((client) => sendTuiState(client, session));
              }, TUI_STATE_DELAY_MS);
              tuiStateTimer.unref?.();
            },
          })
          : null;
        ptySessionsMap.set(ptySessionKey, {
          pty: spawnedPty,
          clients: new Set([ws, ...carriedClients]),
          buffer: [],
          timeoutId: null,
          lastActivityAt: Date.now(),
          projectPath,
          sessionId,
          claudeColorScheme,
          tuiDialog: createTuiDialogTracker(),
          tuiScreen,
          size: { cols: termCols, rows: termRows },
          bypassPermissions: launchedBypassPermissions,
        });

        rememberAttachedPty(ws, spawnedPty);
        carriedClients.forEach((client) => rememberAttachedPty(client, spawnedPty));

        spawnedPty.onData((chunk) => {
          if (!ptySessionKey) {
            return;
          }

          // A pty killed by a restart may still flush output: it is not this
          // session's any more, so none of it is shown or kept for replay.
          const session = ptySessionsMap.get(ptySessionKey);
          if (!session || session.pty !== spawnedPty) {
            return;
          }

          // Output counts as activity, so a detached pty that is still working
          // is not ended; see scheduleDetachedPtyCleanup.
          session.lastActivityAt = Date.now();
          session.tuiDialog.push(chunk);
          session.tuiScreen?.write(chunk);

          if (session.buffer.length < 5000) {
            session.buffer.push(chunk);
          } else {
            session.buffer.shift();
            session.buffer.push(chunk);
          }

          const openClients = Array.from(session.clients).filter(
            (client) => client.readyState === WebSocket.OPEN
          );
          if (openClients.length > 0) {
            let outputData = chunk;
            const cleanChunk = stripAnsiSequences(chunk);
            urlDetectionBuffer = `${urlDetectionBuffer}${cleanChunk}`.slice(-SHELL_URL_PARSE_BUFFER_LIMIT);

            outputData = outputData.replace(
              /OPEN_URL:\s*(https?:\/\/[^\s\x1b\x07]+)/g,
              '[INFO] Opening in browser: $1'
            );

            const emitAuthUrl = (detectedUrl: string, autoOpen = false) => {
              const normalizedUrl = normalizeDetectedUrl(detectedUrl);
              if (!normalizedUrl) {
                return;
              }

              const isNewUrl = !announcedAuthUrls.has(normalizedUrl);
              if (isNewUrl) {
                announcedAuthUrls.add(normalizedUrl);
                const authUrlFrame = JSON.stringify({
                  type: 'auth_url',
                  url: normalizedUrl,
                  autoOpen,
                });
                openClients.forEach((client) => client.send(authUrlFrame));
              }
            };

            const normalizedDetectedUrls = extractUrlsFromText(urlDetectionBuffer)
              .map((url) => normalizeDetectedUrl(url))
              .filter((url): url is string => Boolean(url));

            const dedupedDetectedUrls = Array.from(new Set(normalizedDetectedUrls)).filter(
              (url, _, urls) =>
                !urls.some((otherUrl) => otherUrl !== url && otherUrl.startsWith(url))
            );

            dedupedDetectedUrls.forEach((url) => emitAuthUrl(url, false));

            if (
              shouldAutoOpenUrlFromOutput(cleanChunk) &&
              dedupedDetectedUrls.length > 0
            ) {
              const bestUrl = dedupedDetectedUrls.reduce((longest, current) =>
                current.length > longest.length ? current : longest
              );
              emitAuthUrl(bestUrl, true);
            }

            const outputFrame = JSON.stringify({
              type: 'output',
              data: outputData,
            });
            openClients.forEach((client) => client.send(outputFrame));
          }
        });

        spawnedPty.onExit((exitCode) => {
          if (tuiStateTimer) clearTimeout(tuiStateTimer);
          tuiScreen?.dispose();
          if (!ptySessionKey) {
            return;
          }

          const session = ptySessionsMap.get(ptySessionKey);
          if (session && session.pty !== spawnedPty) {
            // Killed for a restart or replaced by a respawn: that path already
            // told the clients and reset the session activity.
            return;
          }

          if (session) {
            const exitFrame = (
              JSON.stringify({
                type: 'output',
                data: `\r\n\x1b[33mProcess exited with code ${exitCode.exitCode}${
                  exitCode.signal != null ? ` (${exitCode.signal})` : ''
                }\x1b[0m\r\n`,
              })
            );
            session.clients.forEach((client) => {
              if (client.readyState === WebSocket.OPEN) {
                client.send(exitFrame);
              }
            });
          }

          if (session?.timeoutId) {
            clearTimeout(session.timeoutId);
          }

          dependencies.onPtyExit?.(sessionId);
          ptySessionsMap.delete(ptySessionKey);
          if (shellProcess === spawnedPty) {
            shellProcess = null;
          }
        });

        let welcomeMsg = `\x1b[36mStarting terminal in: ${projectPath}\x1b[0m\r\n`;
        if (!isPlainShell) {
          const providerName =
            provider === 'cursor'
              ? 'Cursor'
              : provider === 'codex'
                ? 'Codex'
                : provider === 'opencode'
                    ? 'OpenCode'
                  : 'Claude';
          welcomeMsg = hasSession && resumeSessionId
            ? `\x1b[36mResuming ${providerName} session ${resumeSessionId} in: ${projectPath}\x1b[0m\r\n`
            : `\x1b[36mStarting new ${providerName} session in: ${projectPath}\x1b[0m\r\n`;
        }

        const welcomeFrame = JSON.stringify({
          type: 'output',
          data: welcomeMsg,
        });
        ws.send(welcomeFrame);
        sendClaudeColorScheme(ws, claudeColorScheme);
        sendShellState(ws, launchedBypassPermissions);
        carriedClients.forEach((client) => {
          client.send(
            JSON.stringify({
              type: 'output',
              data: '\r\n\x1b[36m[Session restarted]\x1b[0m\r\n',
            })
          );
          client.send(welcomeFrame);
          sendClaudeColorScheme(client, claudeColorScheme);
          sendShellState(client, launchedBypassPermissions);
        });
        return;
      }

      if (data.type === 'input') {
        // The map is the only truth about which pty a socket feeds: a restart
        // or a respawn replaces the entry, and a pty that ended has none.
        const livePty = livePtyOf(ptySessionKey, ws);
        // The chat bridge numbers its writes: each one is acknowledged once it
        // reached a live pty, or refused, so the chat keeps the message until then.
        const inputId = readString(data.id);
        const ptySession = livePty && ptySessionKey ? ptySessionsMap.get(ptySessionKey) : undefined;
        const inputData = readString(data.data);
        if (livePty && inputId && clientRole === 'bridge' && ptySession
          && (ptySession.tuiDialog.isOpenFor(inputData) || ptySession.tuiScreen?.state().dialog)
          && !dependencies.hasOpenHookRequest?.(ptySession.sessionId)) {
          // The TUI asks for a choice the chat has no card for: this write (and its Enter)
          // would answer it unseen. Refused; the chat keeps the draft and offers the terminal.
          // The Enter that ends a message is judged on the screen before that message's echo.
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'input_error', id: inputId, reason: 'tui-dialog' }));
          }
          return;
        }
        if (livePty) {
          livePty.write(inputData);
          // The chat's own text comes back as echo: never read as the TUI's dialog.
          if (clientRole === 'bridge') ptySession?.tuiDialog.noteWrite(inputData);
          if (inputId && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'input_ack', id: inputId }));
          }
        } else {
          if (inputId && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'input_error', id: inputId }));
          }
          // Never drop input silently: the client marks the pty as ended and
          // brings the session back before its next write. Once per dead pty.
          const deadPty = lastPtyOf.get(ws) ?? 'none';
          if (endNoticedFor.get(ws) !== deadPty) {
            endNoticedFor.set(ws, deadPty);
            sendPtyEndedNotice(ws, 1);
          }
        }
        return;
      }

      if (data.type === 'tui_state_request') {
        const session = ptySessionKey ? ptySessionsMap.get(ptySessionKey) : undefined;
        if (session?.clients.has(ws)) {
          sendTuiState(ws, session);
          tuiModsSent.set(ws, '');
          sendTuiMods(session);
        }
        return;
      }

      if (data.type === 'tui_mouse') {
        const livePty = livePtyOf(ptySessionKey, ws);
        const screen = livePty && ptySessionKey ? ptySessionsMap.get(ptySessionKey)?.tuiScreen : null;
        const action = data.action === 'up' || data.action === 'down' ? data.action : 'click';
        const keys = screen?.mouseInput(Number(data.col), Number(data.row), action);
        if (livePty && keys) livePty.write(keys);
        return;
      }

      if (data.type === 'tui_dialog_answer') {
        const livePty = livePtyOf(ptySessionKey, ws);
        const screen = livePty && ptySessionKey ? ptySessionsMap.get(ptySessionKey)?.tuiScreen : null;
        const answered = Boolean(livePty && screen && await answerTuiDialog(screen, (keys) => livePty.write(keys), {
          dialogId: readString(data.dialogId),
          optionIndex: typeof data.optionIndex === 'number' ? data.optionIndex : null,
        }));
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'tui_dialog_answered', id: readString(data.id), ok: answered }));
        }
        return;
      }

      if (data.type === 'resize') {
        // A bridge (hidden Shell) never changes the pty size: another device may
        // be showing the terminal panel at its own size.
        const livePty = livePtyOf(ptySessionKey, ws);
        if (livePty && readClientRole(data.role, clientRole) === 'panel') {
          const resizedSession = ptySessionKey ? ptySessionsMap.get(ptySessionKey) : undefined;
          if (resizedSession) {
            panelSizes.set(ws, { cols: readNumber(data.cols, 80), rows: readNumber(data.rows, 24) });
            applyPanelSize(resizedSession, ws);
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[ERROR] Shell WebSocket error:', message);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'output',
            data: `\r\n\x1b[31mError: ${message}\x1b[0m\r\n`,
          })
        );
      }
    }
  });

  ws.on('close', () => {
    if (!ptySessionKey) {
      return;
    }

    const session = ptySessionsMap.get(ptySessionKey);
    if (!session) {
      return;
    }

    // Mobile networks can deliver an old socket's close after its replacement
    // has attached. Only the socket that currently owns the PTY may detach it.
    if (!session.clients.delete(ws)) {
      return;
    }

    // The screens still showing the terminal no longer have to fit the one that left.
    if (panelSizes.delete(ws) && session.clients.size > 0) applyPanelSize(session);
    if (session.clients.size > 0) {
      return;
    }

    if (session.timeoutId) {
      clearTimeout(session.timeoutId);
    }

    // The quiet period starts at the detach: output from before it does not
    // shorten the time a client has to come back.
    session.lastActivityAt = Date.now();
    scheduleDetachedPtyCleanup(ptySessionKey, session, PTY_IDLE_CHECK_MS, dependencies);
  });

  ws.on('error', (error) => {
    console.error('[ERROR] Shell WebSocket error:', error);
  });
}
