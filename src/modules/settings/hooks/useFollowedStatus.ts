import { useCallback, useEffect, useRef, useState } from 'react';

import { readApiJson } from '@/shared/api';

// The person finishes most steps elsewhere (a Windows prompt, a page of the service, a phone): the tab follows by itself.
const POLL_MS = 3000;

/**
 * Used by the hooks of the remote tab: what the server says now, read again
 * every few seconds, and the calls that change it. `read` must keep its identity.
 */
export function useFollowedStatus<Status, Action extends string>(read: () => Promise<Response>) {
  // Null until the server's first answer, so the tab does not show a step that is already done.
  const [status, setStatus] = useState<Status | null>(null);
  // The action in progress, whose button waits.
  const [pending, setPending] = useState<Action | null>(null);
  // Why the last action, or the first reading, did not work.
  const [error, setError] = useState<string | null>(null);
  // Counts the actions: a reading begun before one must not undo what it answered.
  const actionCount = useRef(0);

  useEffect(() => {
    let isOpen = true;
    let timer: number | undefined;
    // An error of the reading goes away with the next good one; an action's stays until the next action.
    let readError: string | null = null;
    const follow = async () => {
      const startedAt = actionCount.current;
      try {
        const { data } = await readApiJson<{ data: Status }>(await read());
        if (isOpen && startedAt === actionCount.current) setStatus(data);
        if (isOpen && readError) setError((current) => (current === readError ? null : current));
      } catch (caught) {
        readError = caught instanceof Error ? caught.message : String(caught);
        if (isOpen && startedAt === actionCount.current) setError(readError);
      }
      if (isOpen) timer = window.setTimeout(() => { void follow(); }, POLL_MS);
    };
    void follow();
    return () => {
      isOpen = false;
      window.clearTimeout(timer);
    };
  }, [read]);

  /** Runs a call that answers with the new status. */
  const act = useCallback(async (action: Action, call: () => Promise<Response>) => {
    actionCount.current += 1;
    setPending(action);
    setError(null);
    try {
      const { data } = await readApiJson<{ data: Status }>(await call());
      setStatus(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      actionCount.current += 1;
      setPending(null);
    }
  }, []);

  return { status, pending, error, act };
}
