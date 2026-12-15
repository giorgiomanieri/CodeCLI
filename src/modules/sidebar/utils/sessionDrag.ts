import type { DragEvent } from 'react';

import type { SessionWithProvider } from '@/shared/types';

/** The session being dragged; the browser keeps what a drag carries hidden until the drop. */
export type DraggedSession = { sessionId: string; name: string; projectId: string };

const SESSION_DRAG_TYPE = 'application/x-codecli-session';
let dragged: DraggedSession | null = null;

/** Only Claude resumes a session from another folder. */
export const canDragSession = (session: SessionWithProvider): boolean => session.__provider === 'claude';

/** Starts and ends a drag; for the session rows. */
export function startSessionDrag(event: DragEvent, session: DraggedSession): void {
  dragged = session;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData(SESSION_DRAG_TYPE, session.sessionId);
}
export function endSessionDrag(): void {
  dragged = null;
}

/** The session over this project that can be dropped on it, or null; for the project rows. */
export function getDroppableSession(event: DragEvent, projectId: string): DraggedSession | null {
  return dragged && dragged.projectId !== projectId && event.dataTransfer.types.includes(SESSION_DRAG_TYPE) ? dragged : null;
}
