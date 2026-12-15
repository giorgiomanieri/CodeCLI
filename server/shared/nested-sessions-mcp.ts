import fs from 'node:fs';
import path from 'node:path';

import { appDataDir } from '@/shared/app-identity.js';
import { findApplicationRoot, getModuleDirectory } from '@/shared/utils.js';

/**
 * How the sessions CodeCLI launches get the tool that creates nested sessions:
 * an MCP server handed to Claude Code for that run only (`--mcp-config` in a
 * terminal, `mcpServers` in a chat run). The user's own ~/.claude.json stays
 * untouched, and sessions outside CodeCLI never see it.
 */
export const NESTED_SESSIONS_MCP_NAME = 'codecli-sessions';

/** Names the app session Claude runs in; the shell service already sets it on every terminal. */
export const PARENT_SESSION_ENV = 'CODECLI_APP_SESSION_ID';

/** The server entry for Claude Code, or null while the app is not built (the tool runs the compiled script). Used by the Claude runtime for chat runs. */
export function buildNestedSessionsMcpServer(parentSessionId: string): {
  type: 'stdio'; command: string; args: string[]; env: Record<string, string>;
} | null {
  const script = path.join(
    findApplicationRoot(getModuleDirectory(import.meta.url)),
    'dist-server', 'server', 'modules', 'nested-sessions', 'nested-sessions-mcp.js',
  );
  if (!fs.existsSync(script)) return null;
  return {
    type: 'stdio',
    command: process.execPath,
    args: [script],
    env: {
      [PARENT_SESSION_ENV]: parentSessionId,
      // Under the desktop app this executable is Electron itself, which would open a window.
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    },
  };
}

/** Writes the `--mcp-config` file terminals are launched with, and returns its path (null when there is no tool to offer). Called by the server at start. */
export function writeNestedSessionsMcpConfig(directory: string = appDataDir()): string | null {
  // Claude Code replaces ${VAR} with its own environment, which names the terminal's session.
  const server = buildNestedSessionsMcpServer(`\${${PARENT_SESSION_ENV}}`);
  if (!server) return null;
  const target = path.join(directory, 'nested-sessions-mcp.json');
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(target, JSON.stringify({ mcpServers: { [NESTED_SESSIONS_MCP_NAME]: server } }, null, 2));
    return target;
  } catch (error) {
    console.warn('[WARN] Could not write the nested sessions MCP config:', (error as Error).message);
    return null;
  }
}
