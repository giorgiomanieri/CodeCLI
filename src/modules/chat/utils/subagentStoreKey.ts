const SEPARATOR = '::agent::';

/**
 * The session store keys everything by session id. A subagent's transcript is
 * kept under this key instead, so it never mixes with its parent session's rows
 * and no realtime frame (they carry real session ids) can land in it.
 */
export function subagentStoreKey(sessionId: string, agentId: string): string {
  return `${sessionId}${SEPARATOR}${agentId}`;
}

/** The session and subagent a store key names, or null for an ordinary session id. */
export function parseSubagentStoreKey(key: string): { sessionId: string; agentId: string } | null {
  const index = key.indexOf(SEPARATOR);
  if (index <= 0) return null;
  const agentId = key.slice(index + SEPARATOR.length);
  return agentId ? { sessionId: key.slice(0, index), agentId } : null;
}
