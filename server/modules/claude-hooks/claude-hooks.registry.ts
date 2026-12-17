import { randomUUID } from 'node:crypto';

import { createToolActivityTracker, type ToolActivityTimers } from './claude-hooks.tool-activity.js';

/** A chat WebSocket as the registry sees it: only what it needs to send. */
export type WatcherClient = { readyState: number; send(data: string): void };

/**
 * What the PermissionRequest hook prints back to Claude Code. `updatedInput`
 * replaces the tool's input: AskUserQuestion's answers, or the plan that
 * ExitPlanMode must get back to be approved.
 */
export type HookDecision =
  | { behavior: 'allow'; updatedInput?: Record<string, unknown>; updatedPermissions?: unknown[] }
  | { behavior: 'deny'; message: string };

type PendingPermission = {
  sessionId: string;
  toolName: string;
  input: unknown;
  /** The hook input's `permission_suggestions`: what Claude Code's own "don't ask again" would add. */
  permissionSuggestions?: unknown[];
  settle: (decision: HookDecision | null) => void;
};

/** The chat event that shows a hook-held request; sent when it opens and to clients that start watching later. */
export function permissionRequestEvent(requestId: string, req: { sessionId: string; toolName: string; input: unknown }) {
  return {
    kind: 'permission_request' as const,
    sessionId: req.sessionId,
    requestId,
    toolName: req.toolName,
    input: req.input,
    context: { source: 'terminal-hook' as const },
  };
}

const OPEN_STATE = 1;
/** After this long without any input, the person may have left the device. */
const IN_USE_MS = 120_000;

/**
 * Keeps which chat clients watch which session in split view, and the
 * permission requests that Claude Code hooks are waiting on. One instance per
 * server (`claudeHooksRegistry`); tests build their own.
 */
export function createClaudeHooksRegistry(options: { timers?: ToolActivityTimers; now?: () => number; inUseMs?: number } = {}) {
  // Each client watches at most one session.
  const watchedSession = new Map<WatcherClient, string>();
  // Clients that watch their session from one of its subagent views: they get
  // its cards (for the "question waiting" banner) but nobody reads them there.
  const viewingSubagent = new Set<WatcherClient>();
  // When each client last reported input, while its window is the one in front.
  const lastActiveAt = new Map<WatcherClient, number>();
  const now = options.now ?? Date.now;
  const inUseMs = options.inUseMs ?? IN_USE_MS;
  const pending = new Map<string, PendingPermission>();

  function sendToWatchers(sessionId: string, payload: unknown): void {
    const data = JSON.stringify(payload);
    for (const [client, watched] of watchedSession) {
      if (watched === sessionId && client.readyState === OPEN_STATE) client.send(data);
    }
  }

  const tools = createToolActivityTracker({ send: sendToWatchers, timers: options.timers });

  function hasWatcher(sessionId: string): boolean {
    for (const [client, watched] of watchedSession) {
      if (watched === sessionId && client.readyState === OPEN_STATE) return true;
    }
    return false;
  }

  // The last watcher left: its status line stops. Open permission requests
  // stay pending (a phone that sleeps, a switch to another session): the next
  // watcher gets them again, and the hook's own timeout ends them otherwise.
  function releaseIfUnwatched(sessionId: string | undefined): void {
    if (!sessionId || hasWatcher(sessionId)) return;
    tools.endSession(sessionId, { notify: false });
  }

  /** Whether someone looks at the session itself (not only at one of its subagents). */
  function isAttended(sessionId: string): boolean {
    for (const [client, watched] of watchedSession) {
      if (watched === sessionId && client.readyState === OPEN_STATE && !viewingSubagent.has(client)) return true;
    }
    return false;
  }

  /**
   * For how long someone still counts as being at the session, 0 when nobody is (also when it is only
   * left open on a screen): what decides whether the phone rings now or later.
   */
  function inUseForMs(sessionId: string): number {
    let remaining = 0;
    for (const [client, watched] of watchedSession) {
      if (watched !== sessionId || client.readyState !== OPEN_STATE || viewingSubagent.has(client)) continue;
      const activeAt = lastActiveAt.get(client);
      if (activeAt !== undefined) remaining = Math.max(remaining, activeAt + inUseMs - now());
    }
    return remaining;
  }

  return {
    /** A client reports input in its window, or that its window is no longer in front. */
    notePresence(client: WatcherClient, isActive: boolean): void {
      if (isActive) lastActiveAt.set(client, now());
      else lastActiveAt.delete(client);
    },
    watchSession(client: WatcherClient, sessionId: string | null, options: { viewingSubagent?: boolean } = {}): void {
      const previous = watchedSession.get(client);
      if (sessionId) watchedSession.set(client, sessionId);
      else watchedSession.delete(client);
      if (sessionId && options.viewingSubagent) viewingSubagent.add(client);
      else viewingSubagent.delete(client);
      if (previous === sessionId) return;
      releaseIfUnwatched(previous);
      if (sessionId && client.readyState === OPEN_STATE) {
        for (const [requestId, entry] of pending) {
          if (entry.sessionId === sessionId) client.send(JSON.stringify(permissionRequestEvent(requestId, entry)));
        }
      }
    },
    removeClient(client: WatcherClient): void {
      const previous = watchedSession.get(client);
      watchedSession.delete(client);
      viewingSubagent.delete(client);
      lastActiveAt.delete(client);
      releaseIfUnwatched(previous);
    },
    hasWatcher,
    isAttended,
    inUseForMs,
    sendToWatchers,
    /** PreToolUse in a watched terminal: its status line names the tool and counts its seconds. */
    toolStarted(sessionId: string, toolUseId: string, toolName: string): void {
      if (hasWatcher(sessionId)) tools.toolStarted(sessionId, toolUseId, toolName);
    },
    /** PostToolUse / PostToolUseFailure: the tool is done. */
    toolFinished(sessionId: string, toolUseId: string): void {
      if (hasWatcher(sessionId)) tools.toolFinished(sessionId, toolUseId);
    },
    /** Stop, StopFailure, SessionEnd or the terminal's exit: no tool is running any more. */
    endToolActivity(sessionId: string): void {
      tools.endSession(sessionId);
    },
    openToolCount: tools.openToolCount,
    hasToolTicker: tools.hasTicker,
    openPermission(req: { sessionId: string; toolName: string; input: unknown; permissionSuggestions?: unknown[] }): {
      requestId: string;
      decision: Promise<HookDecision | null>;
    } {
      const requestId = `hook_${randomUUID()}`;
      const decision = new Promise<HookDecision | null>((resolve) => {
        pending.set(requestId, {
          sessionId: req.sessionId,
          toolName: req.toolName,
          input: req.input,
          permissionSuggestions: req.permissionSuggestions,
          settle: (d) => {
            pending.delete(requestId);
            resolve(d);
          },
        });
      });
      return { requestId, decision };
    },
    /** False when the request is unknown or already settled: the first answer wins. */
    resolvePermission(requestId: string, decision: HookDecision | null): boolean {
      const entry = pending.get(requestId);
      if (!entry) return false;
      entry.settle(decision);
      return true;
    },
    cancelPermission(requestId: string): void {
      pending.get(requestId)?.settle(null);
    },
    isHookRequest(requestId: string): boolean {
      return pending.has(requestId);
    },
    /** Whether any request of the session is still open (its card is in the chat). */
    hasOpenPermission(sessionId: string): boolean {
      for (const entry of pending.values()) {
        if (entry.sessionId === sessionId) return true;
      }
      return false;
    },
    /** The requests of the session still waiting for an answer. */
    openPermissionIds(sessionId: string): string[] {
      return [...pending].filter(([, entry]) => entry.sessionId === sessionId).map(([requestId]) => requestId);
    },
    getRequestSession(requestId: string): string | null {
      return pending.get(requestId)?.sessionId ?? null;
    },
    /** What an open request asks for, or null once it is settled. */
    getRequest(requestId: string): { toolName: string; input: unknown; permissionSuggestions?: unknown[] } | null {
      const entry = pending.get(requestId);
      return entry ? { toolName: entry.toolName, input: entry.input, permissionSuggestions: entry.permissionSuggestions } : null;
    },
  };
}

export type ClaudeHooksRegistry = ReturnType<typeof createClaudeHooksRegistry>;

/** The server's single registry, shared by the hook routes and the chat WebSocket. */
export const claudeHooksRegistry = createClaudeHooksRegistry();
