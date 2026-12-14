import { authenticatedFetch } from '@/shared/api';

/** Asks the server whether the session's agents are at work (a turn open, a subagent running). False when it cannot tell. */
export async function fetchSessionAgentsBusy(sessionId: string): Promise<boolean> {
  try {
    const response = await authenticatedFetch(`/api/agents-busy?sessionId=${encodeURIComponent(sessionId)}`);
    if (!response.ok) return false;
    const body = (await response.json()) as { busy?: unknown };
    return body.busy === true;
  } catch {
    return false;
  }
}

/**
 * Before ending a terminal by hand (restart): when its agents are at work,
 * asks "Ci sono agenti al lavoro: chiudere comunque?". Resolves whether to go on.
 */
export async function confirmEndIfAgentsBusy({
  sessionId,
  isBusy = fetchSessionAgentsBusy,
  confirm,
  message,
}: {
  sessionId: string | null | undefined;
  isBusy?: (sessionId: string) => Promise<boolean>;
  confirm: (message: string) => boolean;
  message: string;
}): Promise<boolean> {
  if (!sessionId) return true;
  if (!(await isBusy(sessionId))) return true;
  return confirm(message);
}
