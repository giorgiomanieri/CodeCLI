import { useEffect } from 'react';

import { api } from '@/shared/api';
import { isAndroidApp } from '@/shared/authToken';

/** At most one report this often: the server sends something to the phones only for a session that rang. */
const REPORT_INTERVAL_MS = 3000;

/**
 * Tells the server the person is looking at this session on this computer, so the paired phones
 * remove its notification: when the session opens, when the window comes back to the front, and
 * at each click or key in it (an answer given here while the session was already open).
 * The Android app clears its own notifications, so it reports nothing.
 */
export function usePhoneNotificationsSeen(sessionId: string | null): void {
  useEffect(() => {
    if (!sessionId || isAndroidApp()) return undefined;
    let lastReportAt = 0;
    const report = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      const now = Date.now();
      if (now - lastReportAt < REPORT_INTERVAL_MS) return;
      lastReportAt = now;
      void Promise.resolve(api.settings.phoneNotificationsSeen(sessionId)).catch(() => {
        // A missed report leaves the notification on the phone, as before.
      });
    };
    report();
    window.addEventListener('focus', report);
    document.addEventListener('visibilitychange', report);
    window.addEventListener('pointerdown', report, true);
    window.addEventListener('keydown', report, true);
    return () => {
      window.removeEventListener('focus', report);
      document.removeEventListener('visibilitychange', report);
      window.removeEventListener('pointerdown', report, true);
      window.removeEventListener('keydown', report, true);
    };
  }, [sessionId]);
}
