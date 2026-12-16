import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiJson } from '@/shared/api';
import type { RemoteAccessStatus } from '@/shared/types';

type RemoteAccessAction = 'install' | 'connect' | 'enable' | 'disable';

// The person finishes most steps elsewhere (a Windows prompt, a Tailscale page): the tab follows by itself.
const POLL_MS = 3000;

/** Used by RemoteAccessSettingsTab: how far the access from outside is, and the calls that take it on. */
export function useRemoteAccess() {
  // Null until the server's first answer, so the tab does not show a step that is already done.
  const [status, setStatus] = useState<RemoteAccessStatus | null>(null);
  // The action in progress, whose button waits.
  const [pending, setPending] = useState<RemoteAccessAction | null>(null);
  // Why the last action, or the first reading, did not work.
  const [error, setError] = useState<string | null>(null);
  // Counts the actions: a reading begun before one must not undo what it answered.
  const actionCount = useRef(0);

  useEffect(() => {
    let isOpen = true;
    let timer: number | undefined;
    // An error of the reading goes away with the next good one; an action's stays until the next action.
    let readError: string | null = null;
    const read = async () => {
      const startedAt = actionCount.current;
      try {
        const { data } = await readApiJson<{ data: RemoteAccessStatus }>(await api.remoteAccess.status());
        if (isOpen && startedAt === actionCount.current) setStatus(data);
        if (isOpen && readError) setError((current) => (current === readError ? null : current));
      } catch (caught) {
        readError = caught instanceof Error ? caught.message : String(caught);
        if (isOpen && startedAt === actionCount.current) setError(readError);
      }
      if (isOpen) timer = window.setTimeout(() => { void read(); }, POLL_MS);
    };
    void read();
    return () => {
      isOpen = false;
      window.clearTimeout(timer);
    };
  }, []);

  const act = useCallback(async (action: RemoteAccessAction) => {
    actionCount.current += 1;
    setPending(action);
    setError(null);
    try {
      const { data } = await readApiJson<{ data: RemoteAccessStatus }>(await api.remoteAccess[action]());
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
