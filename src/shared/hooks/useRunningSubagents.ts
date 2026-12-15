import { useEffect, useMemo, useState } from 'react';

import { useWebSocket } from '@/shared/context/WebSocketContext';
import { isSubagentAtWork, useSessionSubagents } from '@/shared/hooks/useSessionSubagents';
import type { SubagentSummary } from '@/shared/types';

const TICK_MS = 5_000;

/**
 * The subagents of a session that are at work now, the first started first.
 * Nothing is read until the session is busy or one of its subagents writes, so
 * looking at an old session costs no request.
 */
export function useRunningSubagents(sessionId: string | null, isBusy: boolean): SubagentSummary[] {
  const { subscribe } = useWebSocket();
  // The session a subagent of which has written while it was viewed.
  const [seenSessionId, setSeenSessionId] = useState<string | null>(null);
  const isFollowed = sessionId !== null && (isBusy || seenSessionId === sessionId);
  const { subagents } = useSessionSubagents(sessionId ?? '', isFollowed);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (sessionId === null) return undefined;
    return subscribe((event) => {
      if (event.kind === 'subagents_updated' && event.sessionId === sessionId) setSeenSessionId(sessionId);
    });
  }, [sessionId, subscribe]);

  // Drops an agent that was killed, whose transcript never says that it ended.
  useEffect(() => {
    setNow(Date.now());
    if (!isFollowed) return undefined;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [isFollowed, subagents]);

  return useMemo(() => (
    isFollowed
      ? subagents
        .filter((subagent) => isSubagentAtWork(subagent, isBusy, now))
        .sort((a, b) => Date.parse(a.startedAt ?? '') - Date.parse(b.startedAt ?? ''))
      : []
  ), [isFollowed, subagents, isBusy, now]);
}
