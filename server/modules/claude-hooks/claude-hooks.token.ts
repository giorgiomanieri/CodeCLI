import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { appConfigDb } from '@/modules/database/index.js';

const TOKEN_KEY = 'claude_hooks_token';

/** The file the hook script reads to find the server: `{ port, token }`. */
export function claudeHooksDescriptorPath(): string {
  return path.join(os.homedir(), '.cloudcli', 'claude-hooks.json');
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

/** Written once the server listens, so a hook finds this server's port. */
export async function writeClaudeHooksDescriptor(port: number): Promise<void> {
  const target = claudeHooksDescriptorPath();
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify({ port, token: getOrCreateClaudeHooksToken() }), { mode: 0o600 });
  await fs.rename(temp, target);
}
