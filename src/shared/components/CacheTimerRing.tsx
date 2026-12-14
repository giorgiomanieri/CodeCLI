import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { serverToLocalMs } from '@/shared/sessionCache';
import { cn } from '@/shared/utils';

type CacheTimerRingProps = {
  /** When the model last answered (ISO time). */
  lastRequestAt: string;
  /** How long the cache lasts after that answer, in ms. */
  ttlMs: number;
  /** Diameter in px. */
  size?: number;
  /** The agent is working: every request renews the cache, so the ring stays full. */
  working?: boolean;
  /** Renders nothing once the cache has expired (the sidebar), instead of the grey empty ring. */
  hideWhenExpired?: boolean;
  className?: string;
};

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const RADIUS = 5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function subscribeToReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;

const isPageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/** The current time, refreshed every second, but only while there is something left to count and the page is visible. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return undefined;
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer !== null || !isPageVisible()) return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 1000);
    };
    const stop = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (isPageVisible() ? start() : stop());
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [running]);
  return now;
}

const formatRemaining = (ms: number): string => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/**
 * A small circle whose arc is the time left before the session's prompt cache
 * expires (answering before then is cheaper and faster): it empties clockwise,
 * is accent-coloured above half, warning-coloured (amber) below a fifth, and grey once
 * the cache has expired. It counts every second while the page is visible.
 */
export default function CacheTimerRing({
  lastRequestAt,
  ttlMs,
  size = 14,
  working = false,
  hideWhenExpired = false,
  className,
}: CacheTimerRingProps) {
  const { t } = useTranslation('chat');
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  // lastRequestAt is on the server's clock; the countdown runs on this device's.
  const expiresAt = serverToLocalMs(Date.parse(lastRequestAt)) + ttlMs;
  const hasExpiry = Number.isFinite(expiresAt) && ttlMs > 0;
  const now = useNow(hasExpiry && !working);

  if (!hasExpiry) return null;
  const remainingMs = working ? ttlMs : Math.max(0, Math.min(ttlMs, expiresAt - now));
  const expired = remainingMs <= 0;
  if (expired && hideWhenExpired) return null;

  const fraction = remainingMs / ttlMs;
  const label = expired ? t('cacheTimer.expired') : t('cacheTimer.valid', { time: formatRemaining(remainingMs) });
  const tone = expired ? 'text-muted-foreground/40' : fraction < 0.2 ? 'text-warning' : 'text-primary';

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-cache-timer=""
      data-cache-fraction={fraction.toFixed(3)}
      className={cn('inline-flex shrink-0 items-center justify-center', tone, className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 14 14" width={size} height={size} aria-hidden="true">
        <circle cx="7" cy="7" r={RADIUS} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
        {!expired && (
          // Drawn from the top, counter-clockwise, so the end that retreats moves clockwise.
          <g transform="translate(14 0) scale(-1 1)">
            <circle
              cx="7"
              cy="7"
              r={RADIUS}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={`${fraction * CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              transform="rotate(-90 7 7)"
              className={reducedMotion ? undefined : 'transition-[stroke-dasharray] duration-1000 ease-linear'}
            />
          </g>
        )}
      </svg>
    </span>
  );
}
