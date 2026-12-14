/**
 * One clock for everything that counts seconds on screen (the cache rings of every sidebar row):
 * a single interval while at least one listener is subscribed and the page is visible, none
 * otherwise. Back to visible, listeners get a tick at once.
 */
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let watchingVisibility = false;

const isPageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

function tick(): void {
  [...listeners].forEach((listener) => listener());
}

function onVisibilityChange(): void {
  update();
  if (timer !== null) tick();
}

function update(): void {
  const shouldRun = listeners.size > 0 && isPageVisible();
  if (shouldRun && timer === null) {
    timer = setInterval(tick, 1000);
  } else if (!shouldRun && timer !== null) {
    clearInterval(timer);
    timer = null;
  }
  const shouldWatch = listeners.size > 0 && typeof document !== 'undefined';
  if (shouldWatch && !watchingVisibility) {
    document.addEventListener('visibilitychange', onVisibilityChange);
    watchingVisibility = true;
  } else if (!shouldWatch && watchingVisibility) {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    watchingVisibility = false;
  }
}

/** Calls `listener` every second while the page is visible; returns the (idempotent) unsubscribe. */
export function subscribeToSecondTick(listener: () => void): () => void {
  const entry = () => listener();
  listeners.add(entry);
  update();
  return () => {
    if (listeners.delete(entry)) update();
  };
}

/** For tests: how many listen, and whether the interval runs. */
export function secondTickerState(): { listeners: number; running: boolean } {
  return { listeners: listeners.size, running: timer !== null };
}
