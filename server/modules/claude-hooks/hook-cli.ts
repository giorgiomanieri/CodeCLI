#!/usr/bin/env node
/**
 * `codecli-claude-hook`: the command Claude Code runs for its Notification,
 * PermissionRequest and tool-activity hooks (installed by
 * claude-hooks.installer.ts). It hands the hook input to the local CodeCLI
 * server, which shows it in the chat of the session in split view.
 *
 * CloudCLI may have its own hooks in the same settings file. For a session that
 * is not CodeCLI's (no CODECLI_APP_SESSION_ID, and a session id the server does
 * not know) the server answers with nothing at once, so this hook prints nothing
 * and the other app decides.
 *
 * It never decides on its own: whenever no answer comes back (server off, no
 * one watching, an error, a timeout) it prints nothing and exits 0, so Claude
 * Code shows its usual prompt.
 */
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { appDataDir } from '@/shared/app-identity.js';
import { isSdkRun } from '@/shared/claude-cli-path.js';

export type HookCliDependencies = {
  readDescriptor(): Promise<{ port: number; token: string; pid?: number } | null>;
  post(url: string, body: unknown, token: string, timeoutMs: number): Promise<unknown>;
  /** Defaults to true when absent. */
  isProcessAlive?(pid: number): boolean;
};

/** process.kill(pid, 0) checks without signalling; EPERM still means the process exists. */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/** The header that carries the hook token (the server still accepts CloudCLI's old name). */
export const HOOK_TOKEN_HEADER = 'x-codecli-hook-token';
export const LEGACY_HOOK_TOKEN_HEADER = 'x-cloudcli-hook-token';

export const NOTIFICATION_TIMEOUT_MS = 2000;
// Ten seconds under the installed hook timeout (a day, claude-hooks.installer.ts), so
// the hook gives up and prints nothing before Claude Code kills it.
export const PERMISSION_TIMEOUT_MS = 86_390_000;
/**
 * Set by the app on the terminal it starts for a session (shell-websocket.service.ts).
 * CloudCLI's CLOUDCLI_APP_SESSION_ID is never read: it names a CloudCLI session.
 */
export const APP_SESSION_ID_ENV = 'CODECLI_APP_SESSION_ID';
/** Tool-activity hooks only report: a slow server must never hold the tool. */
export const TOOL_ACTIVITY_TIMEOUT_MS = 1000;

/** Hooks that tell the chat which tool runs; they never print a decision. */
export const TOOL_ACTIVITY_EVENTS: ReadonlySet<string> = new Set([
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'Stop',
  'StopFailure',
  'SessionEnd',
  'SessionStart',
]);

/** How far from its end a message still asks: a question may be followed by its options. As the chat's own rule, src/modules/chat/utils/openQuestion.ts. */
const QUESTION_TAIL_LENGTH = 600;

/** Whether the turn's last message ends with a question; one in code or in an address asks nothing. */
function endsWithQuestion(message: unknown): boolean {
  if (typeof message !== 'string') return false;
  const text = message.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`]*`|https?:\/\/\S+/g, (match) => '_'.repeat(match.length)).trimEnd();
  return /[?？]/.test(text.slice(-QUESTION_TAIL_LENGTH));
}

function decisionOutput(answer: unknown): string {
  const decision = (answer as { decision?: unknown } | null)?.decision as Record<string, unknown> | null | undefined;
  if (!decision) return '';
  if (decision.behavior === 'allow') {
    const { updatedInput, updatedPermissions } = decision;
    const allow: Record<string, unknown> = { behavior: 'allow' };
    if (updatedInput && typeof updatedInput === 'object' && !Array.isArray(updatedInput)) allow.updatedInput = updatedInput;
    // "Consenti sempre": the rules Claude Code adds, as its own "don't ask again" does.
    if (Array.isArray(updatedPermissions) && updatedPermissions.length > 0) allow.updatedPermissions = updatedPermissions;
    return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: allow } });
  }
  if (decision.behavior === 'deny' && typeof decision.message === 'string') {
    return JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: decision.message } },
    });
  }
  return '';
}

/**
 * Returns what to print on stdout ('' for nothing). Never throws. Inside an
 * SDK run CodeCLI (or CloudCLI) started itself (`CODECLI_SDK_RUN` or
 * `CLOUDCLI_SDK_RUN` set) it stands aside at once: that run's own canUseTool answers.
 */
export async function runHook(
  stdinText: string,
  deps: HookCliDependencies,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  if (isSdkRun(env)) return '';
  try {
    const input = JSON.parse(stdinText) as Record<string, unknown>;
    const event = input?.hook_event_name;
    const isToolActivity = typeof event === 'string' && TOOL_ACTIVITY_EVENTS.has(event);
    if (event !== 'Notification' && event !== 'PermissionRequest' && !isToolActivity) return '';

    const descriptor = await deps.readDescriptor();
    if (!descriptor) return '';
    // A descriptor left by a server that died: its port may now belong to a
    // process that never answers, so do not call it.
    if (typeof descriptor.pid === 'number' && deps.isProcessAlive && !deps.isProcessAlive(descriptor.pid)) return '';
    const base = `http://127.0.0.1:${descriptor.port}/api/claude-hooks`;
    // The app's own id for the session whose terminal runs this Claude: it
    // names the session even when Claude's id is one the app does not know.
    const appSessionId = env[APP_SESSION_ID_ENV];
    const withAppSession = (body: Record<string, unknown>) =>
      (appSessionId ? { ...body, app_session_id: appSessionId } : body);

    if (isToolActivity) {
      // Only what the status line needs: tool_input and tool_response can be large.
      const body = {
        hook_event_name: event,
        session_id: input.session_id,
        tool_name: input.tool_name,
        tool_use_id: input.tool_use_id,
        // For the paired phones, which ring only for a question: the text itself stays here.
        ...(event === 'Stop' ? { asks: endsWithQuestion(input.last_assistant_message) } : {}),
        // SessionEnd's reason: after `clear` the server expects the session's next new id.
        ...(event === 'SessionEnd' && typeof input.reason === 'string' ? { reason: input.reason } : {}),
        // SessionStart's source: `clear` names the id the session has after /clear.
        ...(event === 'SessionStart' && typeof input.source === 'string' ? { source: input.source } : {}),
      };
      await deps.post(`${base}/tool-activity`, withAppSession(body), descriptor.token, TOOL_ACTIVITY_TIMEOUT_MS);
      return '';
    }
    if (event === 'Notification') {
      await deps.post(`${base}/notification`, withAppSession(input), descriptor.token, NOTIFICATION_TIMEOUT_MS);
      return '';
    }
    const answer = await deps.post(`${base}/permission-request`, withAppSession(input), descriptor.token, PERMISSION_TIMEOUT_MS);
    return decisionOutput(answer);
  } catch {
    return '';
  }
}

/** What the installed hook uses: the descriptor in ~/.codecli and HTTP to the server. */
export const realDependencies: HookCliDependencies = {
  async readDescriptor() {
    try {
      const raw = await fs.readFile(path.join(appDataDir(), 'claude-hooks.json'), 'utf8');
      const parsed = JSON.parse(raw) as { port?: unknown; token?: unknown; pid?: unknown };
      if (typeof parsed.port !== 'number' || typeof parsed.token !== 'string') return null;
      return typeof parsed.pid === 'number'
        ? { port: parsed.port, token: parsed.token, pid: parsed.pid }
        : { port: parsed.port, token: parsed.token };
    } catch {
      return null;
    }
  },
  // Not fetch: it gives up on a server that has not answered after five minutes,
  // whatever its signal says, and a question waits for the person much longer.
  async post(url, body, token, timeoutMs) {
    const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      const request = http.request(url, {
        method: 'POST',
        agent: false,
        headers: { 'content-type': 'application/json', [HOOK_TOKEN_HEADER]: token },
        signal: AbortSignal.timeout(timeoutMs),
      }, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
        response.on('error', reject);
      });
      request.on('error', reject);
      request.end(JSON.stringify(body));
    });
    if (status === 204) return null;
    if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
    return JSON.parse(text);
  },
  isProcessAlive,
};

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isEntrypoint) {
  const out = await runHook(await readStdin().catch(() => ''), realDependencies);
  if (out) process.stdout.write(out);
  process.exit(0);
}
