// cross-spawn: drop-in spawn with Windows .cmd/PATHEXT resolution.
import os from 'node:os';

import spawn from 'cross-spawn';

import { resolveClaudeCodeExecutablePath } from '@/shared/claude-cli-path.js';
import { AppError } from '@/shared/utils.js';

import { createClaudeModsRouter } from './claude-mods.routes.js';
import { createClaudeModsService } from './claude-mods.service.js';

const COMMAND_TIMEOUT_MS = 60_000;

function runClaude(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = (message: string) => reject(new AppError(message, { code: 'CLAUDE_MODS_COMMAND_FAILED', statusCode: 502 }));
    // From the home folder: a project's own plugins must not depend on where the server was started.
    const child = spawn(resolveClaudeCodeExecutablePath() ?? 'claude', args, {
      cwd: os.homedir(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: COMMAND_TIMEOUT_MS,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', (error) => fail(`Claude Code could not be started: ${error.message}`));
    child.on('close', (code) => {
      const stdout = Buffer.concat(out).toString('utf8');
      if (code === 0) resolve(stdout);
      else fail((Buffer.concat(err).toString('utf8').trim() || stdout.trim() || `claude ${args.join(' ')} failed`).slice(-800));
    });
  });
}

/** Mounted by the server at /api/claude-mods; the running terminals belong to the websocket module. */
export const createClaudeModsRoutes = (applyToTerminal: Parameters<typeof createClaudeModsRouter>[1]) =>
  createClaudeModsRouter(createClaudeModsService({ runClaude }), applyToTerminal);
