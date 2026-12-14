import express from 'express';

/** How recently a subagent transcript must have been written for its session to count as at work. */
export const SUBAGENT_RECENT_WRITE_MS = 2 * 60 * 1000;

/** The idle-close preference (`idleSessionClose`): never by default, or after 2 hours. */
export type IdleSessionClose = 'never' | '2h';

export const IDLE_SESSION_CLOSE_DEFAULT: IdleSessionClose = 'never';

/** How long a detached idle terminal lives on for the preference; null never ends it. */
export function idleCloseMsFor(preference: unknown): number | null {
  return preference === '2h' ? 2 * 60 * 60 * 1000 : null;
}

/**
 * Whether an app session's Claude is at work, so its terminal is never ended
 * on its own and ending it by hand asks first: a turn open (no Stop since the
 * prompt), a subagent started and not ended, or a subagent transcript written
 * in the last 2 minutes (a background subagent runs on after the main Stop).
 * A background Bash command leaves no trace in the hooks once launched, so it
 * is not seen.
 */
export function createSessionBusyCheck(deps: {
  isActivityBusy: (appSessionId: string) => boolean;
  providerSessionIdOf: (appSessionId: string) => string | null | undefined;
  hasRecentSubagentWrite: (providerSessionId: string, withinMs: number) => boolean;
}) {
  return (appSessionId: string | null | undefined): boolean => {
    if (!appSessionId) return false;
    if (deps.isActivityBusy(appSessionId)) return true;
    const providerSessionId = deps.providerSessionIdOf(appSessionId) ?? appSessionId;
    return deps.hasRecentSubagentWrite(providerSessionId, SUBAGENT_RECENT_WRITE_MS);
  };
}

/**
 * `GET`: `{ busy, busySessionIds }` over the live terminals, or for the one
 * `?sessionId=`. The chat asks before restarting a terminal at work, the
 * desktop app before quitting with its server.
 */
export function createAgentsBusyRouter(deps: {
  listLiveSessionIds: () => string[];
  isSessionBusy: (appSessionId: string) => boolean;
}) {
  const router = express.Router();
  router.get('/', (req, res) => {
    const only = typeof req.query.sessionId === 'string' && req.query.sessionId ? req.query.sessionId : null;
    const candidates = only ? [only] : [...new Set(deps.listLiveSessionIds())];
    const busySessionIds = candidates.filter((id) => {
      try {
        return deps.isSessionBusy(id);
      } catch {
        return true;
      }
    });
    res.json({ busy: busySessionIds.length > 0, busySessionIds });
  });
  return router;
}
