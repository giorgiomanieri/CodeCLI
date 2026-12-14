import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { appConfigDb } from '@/modules/database/index.js';
import { appDataDir } from '@/shared/app-identity.js';

const TOKEN_KEY = 'claude_hooks_token';

/** The file the hook script reads to find the server: `{ port, token, pid }`. */
export function claudeHooksDescriptorPath(): string {
  return path.join(appDataDir(), 'claude-hooks.json');
}

export function getOrCreateClaudeHooksToken(): string {
  const existing = appConfigDb.get(TOKEN_KEY);
  if (typeof existing === 'string' && existing.length > 0) {
    return existing;
  }
  const token = randomBytes(32).toString('hex');
  appConfigDb.set(TOKEN_KEY, token);
  return token;
}

/** Test seams; the server uses the defaults. */
export type ClaudeHooksDescriptorOptions = { path?: string; pid?: number; token?: string };

/**
 * Written once the server listens, so a hook finds this server's port. The pid
 * lets the hook skip a descriptor whose server is gone (see hook-cli.ts).
 */
export async function writeClaudeHooksDescriptor(port: number, options: ClaudeHooksDescriptorOptions = {}): Promise<void> {
  const target = options.path ?? claudeHooksDescriptorPath();
  const pid = options.pid ?? process.pid;
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  const token = options.token ?? getOrCreateClaudeHooksToken();
  await fs.writeFile(temp, JSON.stringify({ port, token, pid }), { mode: 0o600 });
  await fs.rename(temp, target);
}

/**
 * Removed on graceful shutdown, so hooks outside CodeCLI stop calling a port
 * another process may hold later. Only while it still names this port and
 * process: a server started since owns it now. True when it was removed.
 */
export async function removeClaudeHooksDescriptor(port: number, options: Omit<ClaudeHooksDescriptorOptions, 'token'> = {}): Promise<boolean> {
  const target = options.path ?? claudeHooksDescriptorPath();
  const pid = options.pid ?? process.pid;
  try {
    const parsed = JSON.parse(await fs.readFile(target, 'utf8')) as { port?: unknown; pid?: unknown };
    if (parsed.port !== port || parsed.pid !== pid) return false;
    await fs.unlink(target);
    return true;
  } catch {
    return false;
  }
}
