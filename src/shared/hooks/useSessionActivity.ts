import { useEffect, useSyncExternalStore } from 'react';

import { authenticatedFetch } from '@/shared/api';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import type { ServerEvent, SessionActivityState } from '@/shared/types';

type Subscribe = (listener: (event: ServerEvent) => void) => () => void;

const IDLE: SessionActivityState = { activity: 'idle', since: 0 };

/**
 * One store for the whole page, fed by a single websocket subscription: the
 * sidebar shows the activity of every session, and a row must not open its
 * own subscription or request. Entries exist only for sessions that are not
 * idle; an idle session is a missing key.
 */
let activities: ReadonlyMap<string, SessionActivityState> = new Map();
const listeners = new Set<() => void>();
let attachedCount = 0;
let detach: (() => void) | null = null;
/** Sessions a frame touched while the hydration request was in flight: the frame is newer than the response. */
let touchedWhileLoading: Set<string> | null = null;

function publish(next: ReadonlyMap<string, SessionActivityState>): void {
  activities = next;
  listeners.forEach((listener) => listener());
}

function applyFrame(event: ServerEvent): void {
  if (event.kind === 'websocket_reconnected') {
    void hydrate();
    return;
  }
  if (event.kind !== 'session_activity' || typeof event.sessionId !== 'string') return;
  touchedWhileLoading?.add(event.sessionId);
  const next = new Map(activities);
  if (event.activity === 'idle' || typeof event.activity !== 'string') {
    next.delete(event.sessionId);
  } else {
    next.set(event.sessionId, {
      activity: event.activity as SessionActivityState['activity'],
      ...(typeof event.toolName === 'string' ? { toolName: event.toolName } : {}),
      since: typeof event.since === 'number' ? event.since : Date.now(),
    });
  }
  publish(next);
}

async function hydrate(): Promise<void> {
  const touched = new Set<string>();
  touchedWhileLoading = touched;
  try {
    const response = await authenticatedFetch('/api/claude-hooks/activity');
    if (!response.ok) return;
    const snapshot = (await response.json()) as Record<string, SessionActivityState>;
    const next = new Map<string, SessionActivityState>();
    for (const [sessionId, state] of Object.entries(snapshot)) {
      if (!touched.has(sessionId) && state.activity !== 'idle') next.set(sessionId, state);
    }
    for (const sessionId of touched) {
      const live = activities.get(sessionId);
      if (live) next.set(sessionId, live);
    }
    publish(next);
  } catch {
    // The frames that follow still bring the state; there is nothing to show for a failed read.
  } finally {
    if (touchedWhileLoading === touched) touchedWhileLoading = null;
  }
}

function attach(subscribe: Subscribe): () => void {
  if (attachedCount === 0) {
    detach = subscribe(applyFrame);
    void hydrate();
  }
  attachedCount += 1;
  return () => {
    attachedCount -= 1;
    if (attachedCount === 0) {
      detach?.();
      detach = null;
      publish(new Map());
    }
  };
}

const subscribeToStore = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getSnapshot = () => activities;

/** The activity of every session that is not idle, by app session id. */
export function useAllSessionActivity(): Map<string, SessionActivityState> {
  const { subscribe } = useWebSocket();
  useEffect(() => attach(subscribe), [subscribe]);
  return useSyncExternalStore(subscribeToStore, getSnapshot) as Map<string, SessionActivityState>;
}

/** The activity of one session; idle when it is unknown or no session is given. */
export function useSessionActivity(sessionId?: string): SessionActivityState {
  const all = useAllSessionActivity();
  return (sessionId ? all.get(sessionId) : undefined) ?? IDLE;
}
