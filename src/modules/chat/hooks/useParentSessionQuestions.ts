import { useEffect, useState } from 'react';

import type { ServerEvent } from '@/shared/types';

type Subscribe = (listener: (event: ServerEvent) => void) => () => void;

const isTerminalHook = (context: unknown): boolean =>
  Boolean(context && typeof context === 'object' && (context as { source?: unknown }).source === 'terminal-hook');

/**
 * In a subagent view: how many questions the main session's terminal holds
 * open (`permission_request` from its hooks, until resolved or cancelled).
 * The view keeps watching the main session, so the server replays them on
 * entry. `parentSessionId` null (not a subagent view) counts nothing.
 */
export function useParentSessionQuestions(subscribe: Subscribe, parentSessionId: string | null): number {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    setOpenIds(new Set());
    if (!parentSessionId) return undefined;
    return subscribe((event) => {
      if (event.sessionId !== parentSessionId) return;
      if (event.kind === 'open_permissions') {
        // At every (re)connection: what was answered while this client was away is not listed.
        const stillOpen = Array.isArray(event.requestIds) ? event.requestIds : [];
        setOpenIds((previous) => new Set([...previous].filter((id) => stillOpen.includes(id))));
        return;
      }
      const requestId = typeof event.requestId === 'string' ? event.requestId : '';
      if (!requestId) return;
      if (event.kind === 'permission_request' && isTerminalHook(event.context)) {
        setOpenIds((previous) => (previous.has(requestId) ? previous : new Set(previous).add(requestId)));
      } else if (event.kind === 'permission_resolved' || event.kind === 'permission_cancelled') {
        setOpenIds((previous) => {
          if (!previous.has(requestId)) return previous;
          const next = new Set(previous);
          next.delete(requestId);
          return next;
        });
      }
    });
  }, [parentSessionId, subscribe]);

  return parentSessionId ? openIds.size : 0;
}
