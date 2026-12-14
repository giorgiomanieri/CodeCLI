import { useCallback, useEffect, useRef, useState } from 'react';

/** What a Claude Code `Notification` hook reported for a session (server event `terminal_attention`). */
export type TerminalAttention = {
  sessionId: string;
  notificationType: string;
  message: string;
  timestamp?: number;
};

/**
 * Holds the latest terminal alert for the open session in split view. The
 * alert goes stale as soon as the terminal writes to the session's transcript
 * (a new `externalMessageUpdate`) or the person opens another session.
 */
export function useTerminalAttention({
  sessionId,
  externalMessageUpdate,
}: {
  sessionId: string | null;
  externalMessageUpdate?: number;
}) {
  const [attention, setAttention] = useState<TerminalAttention | null>(null);
  const sessionIdRef = useRef(sessionId);
  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  // Cleared during render, not in an effect, so a stale notice never paints.
  const [lastKey, setLastKey] = useState({ sessionId, externalMessageUpdate });
  if (lastKey.sessionId !== sessionId || lastKey.externalMessageUpdate !== externalMessageUpdate) {
    setLastKey({ sessionId, externalMessageUpdate });
    if (attention) setAttention(null);
  }

  const report = useCallback((next: TerminalAttention) => {
    if (!next.sessionId || next.sessionId !== sessionIdRef.current) return;
    setAttention(next);
  }, []);

  const clear = useCallback(() => setAttention(null), []);

  return { attention, report, clear };
}
