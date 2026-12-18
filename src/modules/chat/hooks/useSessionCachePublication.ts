import { useEffect, useRef, useState } from 'react';

import { localToServerMs, publishSessionCache, type SessionCacheInfo } from '@/shared/sessionCache';

/** Claude Code keeps its prompt cache for an hour; used until the server has read the real lifetime. */
const DEFAULT_TTL_MS = 3_600_000;

/**
 * Publishes the open session's prompt-cache timer for the header and the
 * sidebar. `cache` is what the server read from the transcript; while the
 * agent works every request renews the cache (`working` keeps the ring full).
 * When the agent goes back to idle, the history refresh with its last response
 * may not have landed yet, so the timer restarts here from now instead of
 * showing a stale time; the server's value takes over as soon as it is newer.
 */
export function useSessionCachePublication(
  sessionId: string | null,
  cache: SessionCacheInfo | undefined,
  working: boolean,
): void {
  const [restart, setRestart] = useState<{ sessionId: string; atMs: number } | null>(null);
  const wasWorking = useRef(false);

  // Declared first so a changed session forgets the old one's state before the transition below reads it.
  useEffect(() => {
    wasWorking.current = false;
  }, [sessionId]);
  useEffect(() => {
    if (sessionId && wasWorking.current && !working) {
      setRestart({ sessionId, atMs: localToServerMs(Date.now()) });
    }
    wasWorking.current = working;
  }, [sessionId, working]);

  const restartAtMs = restart && restart.sessionId === sessionId ? restart.atMs : null;
  const serverAtMs = cache ? Date.parse(cache.lastRequestAt) : null;
  const lastRequestAtMs = serverAtMs !== null && Number.isFinite(serverAtMs)
    ? Math.max(serverAtMs, restartAtMs ?? serverAtMs)
    : restartAtMs;
  const ttlMs = cache?.ttlMs ?? DEFAULT_TTL_MS;

  useEffect(() => {
    if (sessionId && lastRequestAtMs !== null) {
      publishSessionCache(sessionId, { lastRequestAt: new Date(lastRequestAtMs).toISOString(), ttlMs, working });
    } else if (sessionId) {
      publishSessionCache(sessionId, null);
    }
  }, [lastRequestAtMs, sessionId, ttlMs, working]);
  useEffect(() => {
    if (!sessionId) return undefined;
    return () => publishSessionCache(sessionId, null);
  }, [sessionId]);
}
