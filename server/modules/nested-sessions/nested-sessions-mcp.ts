#!/usr/bin/env node
/**
 * The `codecli-sessions` MCP server: Claude Code starts it inside every session
 * CodeCLI launches (see server/shared/nested-sessions-mcp.ts), so Claude can
 * create sessions nested under the one it runs in. It finds the app through the
 * same descriptor file the hooks use, read at each call: the app may have been
 * restarted on another port since.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

import { appDataDir } from '@/shared/app-identity.js';
import { NESTED_SESSIONS_MCP_NAME, PARENT_SESSION_ENV } from '@/shared/nested-sessions-mcp.js';

type JsonRpcRequest = { id?: string | number | null; method?: string; params?: Record<string, unknown> };
type Post = (action: 'create' | 'list', body: Record<string, unknown>) => Promise<unknown>;

const TOOLS = [
  {
    name: 'create_nested_session',
    description: 'Creates an autonomous CodeCLI session nested under this one in the sidebar. It is a full, independent Claude Code session the user can open and write to: NOT a subagent, and its result does not come back here. Use it when the user asks for a nested or separate session (for example "create a session nested here named X"). With a prompt it starts working on its own right away; without one it waits for the user. It knows nothing of this conversation, so a prompt must stand alone.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The session name shown in the sidebar.' },
        prompt: { type: 'string', description: 'Its first task. Leave it out unless the user wants the session to start working.' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_nested_sessions',
    description: 'Lists the sessions nested under this one, with whether each is working now.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

const readText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

async function postToApp(action: 'create' | 'list', body: Record<string, unknown>): Promise<unknown> {
  let descriptor: { port?: unknown; token?: unknown };
  try {
    descriptor = JSON.parse(await fs.readFile(path.join(appDataDir(), 'claude-hooks.json'), 'utf8')) as typeof descriptor;
  } catch {
    throw new Error('CodeCLI is not running.');
  }
  const response = await fetch(`http://127.0.0.1:${String(descriptor.port)}/api/nested-sessions-mcp/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-codecli-hook-token': String(descriptor.token) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json() as { data?: unknown; error?: { message?: string } };
  if (!response.ok) throw new Error(payload.error?.message ?? `CodeCLI answered ${response.status}.`);
  return payload.data;
}

/** Answers one JSON-RPC request; undefined for a notification. Exported for its test. */
export async function handleNestedSessionsMessage(
  message: JsonRpcRequest,
  parentSessionId: string,
  post: Post = postToApp,
): Promise<unknown> {
  switch (message.method) {
    case 'initialize':
      return { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: NESTED_SESSIONS_MCP_NAME, version: '1.0.0' } };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call': {
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        if (!parentSessionId) throw new Error('This Claude Code was not started by CodeCLI, so there is no session to nest under.');
        let result: unknown;
        if (message.params?.name === 'create_nested_session') {
          result = await post('create', { parentSessionId, name: readText(args.name), prompt: readText(args.prompt) });
        } else if (message.params?.name === 'list_nested_sessions') {
          result = await post('list', { parentSessionId });
        } else {
          throw new Error(`Unknown tool: ${String(message.params?.name)}`);
        }
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] };
      }
    }
    default:
      if (message.id === undefined || message.id === null) return undefined;
      throw new Error(`Unsupported method: ${String(message.method)}`);
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  // Claude Code leaves an unset ${VAR} as it is written in the config.
  const inherited = process.env[PARENT_SESSION_ENV] ?? '';
  const parentSessionId = inherited.startsWith('$') ? '' : inherited;
  // MCP's stdio transport: one JSON-RPC message per line.
  const send = (message: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    let message: JsonRpcRequest;
    try {
      message = JSON.parse(line) as JsonRpcRequest;
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    void handleNestedSessionsMessage(message, parentSessionId)
      .then((result) => {
        if (message.id !== undefined && message.id !== null) send({ id: message.id, result });
      })
      .catch((error: Error) => send({ id: message.id ?? null, error: { code: -32601, message: error.message } }));
  }
}
