import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import type { SubagentSummary } from '@/shared/types';

const byNewestActivity = (a: SubagentSummary, b: SubagentSummary) =>
  Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);

/**
 * The subagents of one session, newest activity first. Nothing is requested
 * until `enabled` turns true (the row's list was opened), so a sidebar full of
 * sessions costs no reads. After that the list follows `subagents_updated`:
 * a known subagent only moves by its new activity time, an unknown one makes
 * the list load again.
 */
export function useSessionSubagents(sessionId: string, enabled: boolean): { subagents: SubagentSummary[]; loading: boolean } {
  const { subscribe } = useWebSocket();
  const [subagents, setSubagents] = useState<SubagentSummary[]>([]);
  const [loaded, setLoaded] = useState(false);
  const subagentsRef = useRef<SubagentSummary[]>([]);
  const requestRef = useRef(0);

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
    if (!enabled) return;
    void load();
  }, [enabled, load]);

  useEffect(() => {
    if (!enabled) return undefined;
    return subscribe((event) => {
      if (event.kind === 'websocket_reconnected') {
        void load();
        return;
      }
      if (event.kind !== 'subagents_updated' || event.sessionId !== sessionId) return;
      const { agentId, lastActivityAt } = event;
      if (typeof agentId !== 'string' || typeof lastActivityAt !== 'string') return;
      const known = subagentsRef.current.find((subagent) => subagent.agentId === agentId);
      // The server said this subagent had not replied yet: its model is in the
      // file now, so the list is read again instead of only moving the row.
      if (known && known.model !== null) {
        apply(
          subagentsRef.current
            .map((subagent) => (subagent.agentId === agentId ? { ...subagent, lastActivityAt } : subagent))
            .sort(byNewestActivity),
        );
      } else {
        void load();
      }
    });
  }, [enabled, sessionId, subscribe, load, apply]);

  return { subagents, loading: enabled && !loaded };
}
