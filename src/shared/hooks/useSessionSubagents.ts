import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import type { SubagentSummary } from '@/shared/types';

const byNewestActivity = (a: SubagentSummary, b: SubagentSummary) =>
  Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);

/** How long ago an agent may have written last and still count as at work. */
const GUESSED_WINDOW_MS = 15_000;
const QUIET_WINDOW_MS = 5 * 60_000;
const BUSY_WINDOW_MS = 30 * 60_000;

/**
 * Whether a subagent is at work. Its transcript says when it ended, but not
 * when it was killed, so a silent one is given up after a while: later while
 * its session is busy, since a long command writes nothing until it ends. An
 * older server does not say; then only a write just made in a busy session counts.
 */
export function isSubagentAtWork(subagent: SubagentSummary, isSessionBusy: boolean, now: number): boolean {
  const age = now - Date.parse(subagent.lastActivityAt);
  if (subagent.isRunning === undefined) return isSessionBusy && age <= GUESSED_WINDOW_MS;
  return subagent.isRunning && age <= (isSessionBusy ? BUSY_WINDOW_MS : QUIET_WINDOW_MS);
}

/**
 * The subagents of one session, newest activity first. Nothing is requested
 * until `open` turns true (the row's list was opened), so a sidebar full of
 * sessions costs no reads. While open the list follows `subagents_updated`:
 * a known subagent only moves by its new activity time, an unknown one makes
 * the list load again. Closed again, it reads nothing: an update (or a
 * reconnect) only marks it stale, and reopening reads it once.
 */
export function useSessionSubagents(sessionId: string, open: boolean): { subagents: SubagentSummary[]; loading: boolean } {
  const { subscribe } = useWebSocket();
  const [subagents, setSubagents] = useState<SubagentSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const subagentsRef = useRef<SubagentSummary[]>([]);
  const requestRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;
  // Loaded once (so it listens from then on), and whether something changed while closed.
  const [everOpened, setEverOpened] = useState(open);
  const staleRef = useRef(true);

  const apply = useCallback((next: SubagentSummary[]) => {
    subagentsRef.current = next;
    setSubagents(next);
  }, []);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const payload = await readApiJson<{ data: { subagents: SubagentSummary[] } }>(await api.sessionSubagents(sessionId));
      if (request === requestRef.current) apply([...payload.data.subagents].sort(byNewestActivity));
    } catch {
      // A failed read leaves the list as it was; the next frame or opening tries again.
    } finally {
      if (request === requestRef.current) setLoaded(true);
    }
  }, [sessionId, apply]);

  useEffect(() => {
    staleRef.current = true;
    // Another session's subagents are not this one's.
    if (subagentsRef.current.length > 0) {
      apply([]);
      setLoaded(false);
    }
  }, [sessionId, apply]);

  useEffect(() => {
    if (!open) return;
    setEverOpened(true);
    if (!staleRef.current) return;
    staleRef.current = false;
    void load();
  }, [open, load]);

  useEffect(() => {
    if (!everOpened) return undefined;
    return subscribe((event) => {
      if (event.kind === 'websocket_reconnected') {
        if (openRef.current) void load();
        else staleRef.current = true;
        return;
      }
      if (event.kind !== 'subagents_updated' || event.sessionId !== sessionId) return;
      if (!openRef.current) {
        staleRef.current = true;
        return;
      }
      const { agentId, lastActivityAt, isRunning } = event;
      if (typeof agentId !== 'string' || typeof lastActivityAt !== 'string') return;
      const known = subagentsRef.current.find((subagent) => subagent.agentId === agentId);
      // The server said this subagent had not replied yet: its model is in the
      // file now, so the list is read again instead of only moving the row.
      if (known && known.model !== null) {
        apply(
          subagentsRef.current
            .map((subagent) => (subagent.agentId === agentId ? { ...subagent, lastActivityAt, ...(typeof isRunning === 'boolean' ? { isRunning } : {}) } : subagent))
            .sort(byNewestActivity),
        );
      } else {
        void load();
      }
    });
  }, [everOpened, sessionId, subscribe, load, apply]);

  return { subagents, loading: open && !loaded };
}
