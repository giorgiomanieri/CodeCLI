import { randomUUID } from 'node:crypto';

/** A chat WebSocket as the registry sees it: only what it needs to send. */
export type WatcherClient = { readyState: number; send(data: string): void };

/** What the PermissionRequest hook prints back to Claude Code. */
export type HookDecision = { behavior: 'allow' } | { behavior: 'deny'; message: string };

type PendingPermission = {
  sessionId: string;
  settle: (decision: HookDecision | null) => void;
};

const OPEN_STATE = 1;

/**
 * Keeps which chat clients watch which session in split view, and the
 * permission requests that Claude Code hooks are waiting on. One instance per
 * server (`claudeHooksRegistry`); tests build their own.
 */
export function createClaudeHooksRegistry() {
  // Each client watches at most one session.
  const watchedSession = new Map<WatcherClient, string>();
  const pending = new Map<string, PendingPermission>();

  return {
    watchSession(client: WatcherClient, sessionId: string | null): void {
      if (sessionId) watchedSession.set(client, sessionId);
      else watchedSession.delete(client);
    },
    removeClient(client: WatcherClient): void {
      watchedSession.delete(client);
    },
    hasWatcher(sessionId: string): boolean {
      for (const [client, watched] of watchedSession) {
        if (watched === sessionId && client.readyState === OPEN_STATE) return true;
      }
      return false;
    },
    sendToWatchers(sessionId: string, payload: unknown): void {
      const data = JSON.stringify(payload);
      for (const [client, watched] of watchedSession) {
        if (watched === sessionId && client.readyState === OPEN_STATE) client.send(data);
      }
    },
    openPermission(req: { sessionId: string; toolName: string; input: unknown }): {
      requestId: string;
      decision: Promise<HookDecision | null>;
    } {
      const requestId = `hook_${randomUUID()}`;
      const decision = new Promise<HookDecision | null>((resolve) => {
        pending.set(requestId, {
          sessionId: req.sessionId,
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
    getRequestSession(requestId: string): string | null {
      return pending.get(requestId)?.sessionId ?? null;
    },
  };
}

export type ClaudeHooksRegistry = ReturnType<typeof createClaudeHooksRegistry>;

/** The server's single registry, shared by the hook routes and the chat WebSocket. */
export const claudeHooksRegistry = createClaudeHooksRegistry();
