import { useCallback, useEffect, useRef, useState } from 'react';

import type { SessionActivity } from '@/shared/types';

/**
 * Longest wait for the next frame: the server repeats the status every second
 * while a tool runs, so a line that stops hearing from it (a lost clear, a
 * dropped socket) goes away by itself.
 */
export const TERMINAL_TOOL_STATUS_STALE_MS = 5000;

/**
 * Split view: the tool the Claude CLI beside the chat is running, from the
 * `status` frames of its PreToolUse / PostToolUse hooks. Kept apart from the
 * processing map, which stands for a chat run: a terminal tool must not block
 * the composer, the Stop button or the transcript reloads. An empty text, a
 * new session or silence clears it.
 */
export function useTerminalToolStatus({ sessionId }: { sessionId: string | null }) {
  const [status, setStatus] = useState<{ sessionId: string; activity: SessionActivity; receivedAt: number } | null>(null);
  const sessionIdRef = useRef(sessionId);
  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  // Cleared during render, not in an effect, so another session's line never paints.
  const [lastSessionId, setLastSessionId] = useState(sessionId);
  if (lastSessionId !== sessionId) {
    setLastSessionId(sessionId);
    if (status) setStatus(null);
  }

  const report = useCallback((reportedSessionId: string, text: string) => {
    if (!reportedSessionId || reportedSessionId !== sessionIdRef.current) return;
    if (!text) {
      setStatus(null);
      return;
    }
    setStatus((previous) => ({
      sessionId: reportedSessionId,
      receivedAt: Date.now(),
      activity: {
        statusText: text,
        canInterrupt: false,
        // The indicator's clock keeps running across the ticks of one tool run.
        startedAt: previous?.sessionId === reportedSessionId ? previous.activity.startedAt : Date.now(),
      },
    }));
  }, []);

  const receivedAt = status?.receivedAt ?? null;
  useEffect(() => {
    if (receivedAt === null) return undefined;
    const timer = setTimeout(() => setStatus(null), TERMINAL_TOOL_STATUS_STALE_MS);
    return () => clearTimeout(timer);
  }, [receivedAt]);

  return { activity: status && status.sessionId === sessionId ? status.activity : null, report };
}
