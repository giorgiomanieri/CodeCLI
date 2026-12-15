import { useCallback, useEffect, useRef, useState } from 'react';

/** What a Claude Code `Notification` hook reported for a session (server event `terminal_attention`). */
export type TerminalAttention = {
  sessionId: string;
  notificationType: string;
  message: string;
  timestamp?: number;
};

/** Notifications that tell something and wait for nobody. */
const INFORMATIVE_TYPES = new Set(['auth_success', 'elicitation_complete', 'elicitation_response', 'agent_completed']);

/**
 * Where the alert sends the person, or null for no alert. A card pending in
 * the chat is itself the place to answer. `idle_prompt` only says that
 * Claude's turn is over: it counts when Claude ended it with a question, which
 * is in the chat. Anything else waits in the terminal.
 */
export function terminalAttentionTarget(
  attention: TerminalAttention | null,
  pendingPermissionRequests: ReadonlyArray<unknown>,
  hasQuestionInChat: boolean,
): 'chat' | 'terminal' | null {
  if (!attention || pendingPermissionRequests.length > 0 || INFORMATIVE_TYPES.has(attention.notificationType)) return null;
  if (attention.notificationType === 'idle_prompt') return hasQuestionInChat ? 'chat' : null;
  return 'terminal';
}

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
