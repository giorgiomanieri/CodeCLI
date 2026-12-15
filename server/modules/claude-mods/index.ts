// cross-spawn: drop-in spawn with Windows .cmd/PATHEXT resolution.
import os from 'node:os';
import readline from 'node:readline';

import spawn from 'cross-spawn';

import { projectsDb } from '@/modules/database/index.js';
import { resolveClaudeCodeExecutablePath } from '@/shared/claude-cli-path.js';
import { codeModeEnv } from '@/shared/claude-code-mode.js';
import { AppError } from '@/shared/utils.js';

import { createClaudeModsRouter } from './claude-mods.routes.js';
import { createClaudeModsService } from './claude-mods.service.js';
import { createCodeModeComparisonService } from './code-mode-comparison.service.js';

const COMMAND_TIMEOUT_MS = 60_000;
const COMPARISON_TIMEOUT_MS = 60 * 60_000;

type RunOptions = { cwd?: string; input?: string; timeout?: number; signal?: AbortSignal; anyExitCode?: boolean; onLine?: (line: string) => void };

function runClaude(args: string[], { cwd = os.homedir(), input, timeout = COMMAND_TIMEOUT_MS, signal, anyExitCode, onLine }: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = (message: string) => reject(new AppError(message, { code: 'CLAUDE_MODS_COMMAND_FAILED', statusCode: 502 }));
    // From the home folder: a project's own plugins must not depend on where the server was started.
    const child = spawn(resolveClaudeCodeExecutablePath() ?? 'claude', args, {
      cwd,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
      timeout,
    });
    // On Windows killing Claude alone would leave the commands it started running.
    const stop = () => {
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else child.kill();
    };
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });
    // A Claude that fails to start closes its input early; its exit says why.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk));
    if (onLine && child.stdout) readline.createInterface({ input: child.stdout }).on('line', onLine);
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => fail(`Claude Code could not be started: ${error.message}`));
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      const stdout = Buffer.concat(out).toString('utf8');
      if (code === 0 || (anyExitCode && stdout.trim())) resolve(stdout);
      else fail((Buffer.concat(err).toString('utf8').trim() || stdout.trim() || `claude ${args.join(' ')} failed`).slice(-800));
    });
  });
}

/** Mounted by the server at /api/claude-mods; the running terminals belong to the websocket module. */
export const createClaudeModsRoutes = (applyToTerminal: Parameters<typeof createClaudeModsRouter>[2]) => createClaudeModsRouter(createClaudeModsService({ runClaude }), createCodeModeComparisonService({
  // Not saved as a session, and in auto mode: nobody is there to answer a permission request.
  runTask: ({ cwd, codeMode, model, task, note, signal, onLine }) => runClaude([
    '-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--permission-mode', 'auto',
    '--settings', JSON.stringify({ env: codeModeEnv(codeMode) }),
    '--append-system-prompt', note,
    ...(model ? ['--model', model] : []),
  ], { cwd, input: task, signal, timeout: COMPARISON_TIMEOUT_MS, anyExitCode: true, onLine }),
  getProjectPath: (projectId) => projectsDb.getProjectPathById(projectId),
}), applyToTerminal);
