import { useSyncExternalStore } from 'react';

// ---------------------------------------------------------------------------
// The prompt-cache timer of the open session, shared with the workspace header
// and the sidebar. The chat owns the transcript, so it publishes the timer here
// (as with the token total and the model) and the others read it. Only the
// session whose history is loaded has one: the sidebar shows a ring for it and
// none for the sessions it has not loaded.
// ---------------------------------------------------------------------------

export type SessionCacheInfo = {
  /** When the model last answered (ISO time, from the transcript). */
  lastRequestAt: string;
  /** How long the cache entry that answer left lasts: 5 minutes or 1 hour. */
  ttlMs: number;
};

export type SessionCacheTimer = SessionCacheInfo & {
  /** The agent is working, so every request renews the cache: the ring stays full. */
  working: boolean;
};

const timers = new Map<string, SessionCacheTimer>();
const listeners = new Set<() => void>();

const sameTimer = (a: SessionCacheTimer, b: SessionCacheTimer): boolean =>
  a.lastRequestAt === b.lastRequestAt && a.ttlMs === b.ttlMs && a.working === b.working;

/** Records the timer of `sessionId`, or forgets it when `timer` is null. Listeners are told only of a real change. */
export function publishSessionCache(sessionId: string, timer: SessionCacheTimer | null): void {
  const known = timers.get(sessionId);
  if (timer === null) {
    if (known === undefined) return;
    timers.delete(sessionId);
  } else {
    if (known !== undefined && sameTimer(known, timer)) return;
    timers.set(sessionId, timer);
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The timer published for `sessionId`, or null while there is none. */
export function useSessionCache(sessionId: string | null | undefined): SessionCacheTimer | null {
  return useSyncExternalStore(subscribe, () => (sessionId ? timers.get(sessionId) ?? null : null));
}
