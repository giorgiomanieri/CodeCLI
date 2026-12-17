import { useEffect } from 'react';

// Well under the two minutes after which the server takes the person for gone.
const REPORT_INTERVAL_MS = 30_000;
const INPUT_EVENTS = ['keydown', 'pointerdown', 'wheel', 'touchmove'] as const;

/** Used by WorkspaceMain: tells the server whether someone is at this window, so that the paired phones ring only when nobody is. */
export function useSessionPresence(isConnected: boolean, sendMessage: (message: { type: string; active: boolean }) => void): void {
  useEffect(() => {
    if (!isConnected) return undefined;
    let reportedAt: number | null = null;
    const isInFront = () => document.visibilityState === 'visible' && document.hasFocus();
    const noteInput = () => {
      if (!isInFront() || (reportedAt !== null && Date.now() - reportedAt < REPORT_INTERVAL_MS)) return;
      reportedAt = Date.now();
      sendMessage({ type: 'terminal-hooks.presence', active: true });
    };
    const noteWindow = () => {
      if (isInFront()) {
        noteInput();
      } else if (reportedAt !== null) {
        reportedAt = null;
        sendMessage({ type: 'terminal-hooks.presence', active: false });
      }
    };
    noteWindow();
    INPUT_EVENTS.forEach((name) => window.addEventListener(name, noteInput, { passive: true, capture: true }));
    window.addEventListener('focus', noteWindow);
    window.addEventListener('blur', noteWindow);
    document.addEventListener('visibilitychange', noteWindow);
    return () => {
      INPUT_EVENTS.forEach((name) => window.removeEventListener(name, noteInput, { capture: true }));
      window.removeEventListener('focus', noteWindow);
      window.removeEventListener('blur', noteWindow);
      document.removeEventListener('visibilitychange', noteWindow);
    };
  }, [isConnected, sendMessage]);
}
