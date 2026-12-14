import { useSyncExternalStore } from 'react';

// ---------------------------------------------------------------------------
// The model the open session last ran on, shared with the workspace header. The
// chat owns the transcript and the header sits outside it, so the chat
// publishes the model here and the header reads it (as with the token total).
// ---------------------------------------------------------------------------

const models = new Map<string, string>();
const listeners = new Set<() => void>();

/** Records the model of `sessionId`, or forgets it when `model` is null. Listeners are told only of a real change. */
export function publishSessionModel(sessionId: string, model: string | null): void {
  if (models.get(sessionId) === (model ?? undefined)) return;
  if (model === null) {
    models.delete(sessionId);
  } else {
    models.set(sessionId, model);
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The model published for `sessionId`, or null while none is known. */
export function useSessionModel(sessionId: string | null): string | null {
  return useSyncExternalStore(subscribe, () => (sessionId ? models.get(sessionId) ?? null : null));
}
