import { useSyncExternalStore } from 'react';

/**
 * Whether the claude running in a session's terminal was launched with
 * --dangerously-skip-permissions, as the server says (its shell_state frame). Every terminal
 * attached to the session (the chat's hidden bridge, a panel) publishes what it heard under its
 * own owner, and clears it when its socket closes. Read by the chat's notice, which must show the
 * mode the terminal really runs in, not the stored wish that only applies from the next launch.
 */

const modes = new Map<string, Map<symbol, boolean>>();
const listeners = new Set<() => void>();

export function publishRunningBypassPermissions(sessionId: string | null, owner: symbol, value: boolean | null): void {
  const key = sessionId ?? '';
  const owners = modes.get(key) ?? new Map<symbol, boolean>();
  if (value === null ? !owners.has(owner) : owners.get(owner) === value) return;
  if (value === null) owners.delete(owner);
  else owners.set(owner, value);
  if (owners.size === 0) modes.delete(key);
  else modes.set(key, owners);
  listeners.forEach((listener) => listener());
}

/** True or false while a terminal of the session runs and has said so; null otherwise. */
export function readRunningBypassPermissions(sessionId: string | null): boolean | null {
  const owners = modes.get(sessionId ?? '');
  if (!owners || owners.size === 0) return null;
  // Every client of a session shares one pty: any "on" means it runs with the bypass.
  return [...owners.values()].some(Boolean);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useRunningBypassPermissions(sessionId: string | null): boolean | null {
  return useSyncExternalStore(subscribe, () => readRunningBypassPermissions(sessionId));
}
