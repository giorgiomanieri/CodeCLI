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

// The server's clock can differ from this device's (a phone on the LAN), and
// the timer is a difference of the two, so the gap seen on the latest server
// message is kept and applied: `serverMs - offset` is the same instant here.
let serverClockOffsetMs = 0;

/** Notes the server's clock (ms since the epoch) as read just now, from any message that carries it. */
export function noteServerTime(serverNowMs: number | string | null | undefined): void {
  const parsed = typeof serverNowMs === 'string' ? Date.parse(serverNowMs) : serverNowMs;
  if (typeof parsed === 'number' && Number.isFinite(parsed)) {
    serverClockOffsetMs = parsed - Date.now();
  }
}

/** An instant of the server's clock (ms) as this device's clock reads it. */
export const serverToLocalMs = (serverMs: number): number => serverMs - serverClockOffsetMs;

/** Now on the server's clock (ms): what to store as a request time that happened here. */
export const localToServerMs = (localMs: number): number => localMs + serverClockOffsetMs;

/** Test hook: forget the noted clock gap. */
export const resetServerClockOffset = (): void => {
  serverClockOffsetMs = 0;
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
