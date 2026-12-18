import { useEffect, useState } from 'react';

import { api } from '@/shared/api';
import type { CodaSnapshot } from '@/shared/types';

/** Reads often while the panel is open, seldom while it is closed (only the button's count needs it then). */
const OPEN_POLL_MS = 3_000;
const CLOSED_POLL_MS = 15_000;

/** Used by the project workspace: the project's work queue, read again on a timer, and how many items wait for the person. */
export function useCoda(projectPath: string | null, isOpen: boolean): { snapshot: CodaSnapshot | null; hasError: boolean; waitingCount: number } {
  // The last queue read, kept with the project it belongs to so a change of project never shows the old one.
  const [read, setRead] = useState<{ projectPath: string; snapshot: CodaSnapshot } | null>(null);
  // Whether the last read failed; the last good queue stays shown.
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (!projectPath) return undefined;
    let isActive = true;
    const load = async () => {
      try {
        const response = await api.coda(projectPath);
        const body = await response.json() as { data?: CodaSnapshot };
        if (!response.ok || !body.data) throw new Error('no data');
        if (isActive) { setRead({ projectPath, snapshot: body.data }); setHasError(false); }
      } catch {
        if (isActive) setHasError(true);
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, isOpen ? OPEN_POLL_MS : CLOSED_POLL_MS);
    return () => { isActive = false; window.clearInterval(timer); };
  }, [projectPath, isOpen]);

  const snapshot = read && read.projectPath === projectPath ? read.snapshot : null;
  const waitingCount = snapshot ? snapshot.sessions.reduce((sum, session) => sum + session.waiting.length, 0) + snapshot.user.length : 0;
  return { snapshot, hasError, waitingCount };
}
