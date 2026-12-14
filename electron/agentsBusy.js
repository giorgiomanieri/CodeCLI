/**
 * Before the desktop app ends its own server (Esci, Riavvia server): when
 * terminals still have agents at work, the person is asked first. The local
 * server answers on a loopback-only route.
 */

export const AGENTS_BUSY_MESSAGE = 'Ci sono agenti al lavoro: chiudere comunque?';

/** How many live terminals have agents at work; 0 when the server does not answer in time. */
export async function fetchBusyAgentCount(baseUrl, { fetchImpl = fetch, timeoutMs = 2000 } = {}) {
  if (!baseUrl) return 0;
  try {
    const response = await fetchImpl(new URL('/api/local/agents-busy', baseUrl).toString(), {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return 0;
    const body = await response.json();
    return Array.isArray(body?.busySessionIds) ? body.busySessionIds.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Resolves whether to go on. `endsServer` false (no owned server, or the
 * server is kept running after quitting): nothing ends, nothing is asked.
 */
export async function confirmIfAgentsBusy({ endsServer, countBusy, ask }) {
  if (!endsServer) return true;
  const busy = await countBusy();
  if (busy <= 0) return true;
  return ask(AGENTS_BUSY_MESSAGE, busy);
}
