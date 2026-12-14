import assert from 'node:assert/strict';

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import CacheTimerRing from '@/shared/components/CacheTimerRing';
import { noteServerTime, resetServerClockOffset } from '@/shared/sessionCache';

/**
 * The cache-expiry ring: the arc left is the time left, the label says it in
 * Italian, it is warning-coloured under a fifth and grey once expired, and it
 * counts every second.
 */

const START = new Date('2026-12-14T10:00:00.000Z');
const iso = (offsetMs: number) => new Date(START.getTime() + offsetMs).toISOString();

const stubReducedMotion = (reduce: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
};

beforeEach(async () => {
  await i18n.changeLanguage('it');
  stubReducedMotion(false);
  vi.useFakeTimers();
  vi.setSystemTime(START);
});

afterEach(() => {
  resetServerClockOffset();
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ring = (container: HTMLElement) => container.querySelector('[data-cache-timer]');

test('the arc is half full after 150 s of 300 s', () => {
  const { container } = render(<CacheTimerRing lastRequestAt={iso(-150_000)} ttlMs={300_000} />);
  assert.equal(ring(container)?.getAttribute('data-cache-fraction'), '0.500');
  const arc = container.querySelector('circle[stroke-dasharray]');
  const [shown, total] = (arc?.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);
  assert.ok(Math.abs(shown / total - 0.5) < 0.001);
});

test("a device clock that differs from the server's does not change the countdown", () => {
  // The server's clock is 10 minutes ahead of this device: its last request, 150 s ago by its clock, is 150 s ago here too.
  noteServerTime(START.getTime() + 600_000);
  const { container } = render(<CacheTimerRing lastRequestAt={iso(600_000 - 150_000)} ttlMs={300_000} />);
  assert.equal(ring(container)?.getAttribute('data-cache-fraction'), '0.500');
});

test('the label counts down to expiry, then reads expired', () => {
  const { container } = render(<CacheTimerRing lastRequestAt={iso(-298_500)} ttlMs={300_000} />);
  assert.equal(ring(container)?.getAttribute('aria-label'), 'Cache valida ancora 0:02');
  assert.equal(ring(container)?.getAttribute('title'), 'Cache valida ancora 0:02');

  act(() => { vi.advanceTimersByTime(1000); });
  assert.equal(ring(container)?.getAttribute('aria-label'), 'Cache valida ancora 0:01');

  act(() => { vi.advanceTimersByTime(1000); });
  assert.equal(ring(container)?.getAttribute('aria-label'), 'Cache scaduta');
  assert.equal(container.querySelector('circle[stroke-dasharray]'), null);
});

test('the colour is accent above half, warning under a fifth, grey when expired', () => {
  const cls = (offset: number) => ring(render(<CacheTimerRing lastRequestAt={iso(offset)} ttlMs={300_000} />).container)?.getAttribute('class') ?? '';
  assert.match(cls(-60_000), /text-primary/);
  assert.match(cls(-270_000), /text-warning/);
  assert.match(cls(-400_000), /text-muted-foreground/);
});

test('with the agent working the ring stays full', () => {
  const { container } = render(<CacheTimerRing lastRequestAt={iso(-250_000)} ttlMs={300_000} working />);
  assert.equal(ring(container)?.getAttribute('data-cache-fraction'), '1.000');
  act(() => { vi.advanceTimersByTime(120_000); });
  assert.equal(ring(container)?.getAttribute('data-cache-fraction'), '1.000');
});

test('hideWhenExpired renders nothing once the cache has expired', () => {
  const { container } = render(<CacheTimerRing lastRequestAt={iso(-299_000)} ttlMs={300_000} hideWhenExpired />);
  assert.ok(ring(container));
  act(() => { vi.advanceTimersByTime(1500); });
  assert.equal(ring(container), null);
});

test('with reduced motion the arc has no transition', () => {
  stubReducedMotion(true);
  const { container } = render(<CacheTimerRing lastRequestAt={iso(-10_000)} ttlMs={300_000} />);
  assert.doesNotMatch(container.innerHTML, /transition/);
  cleanup();
  stubReducedMotion(false);
  assert.match(render(<CacheTimerRing lastRequestAt={iso(-10_000)} ttlMs={300_000} />).container.innerHTML, /transition/);
});

test('it counts only while the page is visible', () => {
  const { container } = render(<CacheTimerRing lastRequestAt={iso(-100_000)} ttlMs={300_000} />);
  const before = ring(container)?.getAttribute('aria-label');
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  act(() => { vi.advanceTimersByTime(30_000); });
  assert.equal(ring(container)?.getAttribute('aria-label'), before);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  assert.notEqual(ring(container)?.getAttribute('aria-label'), before);
});

test('many rings share one ticker, and expired or working rings do not tick at all', async () => {
  const { secondTickerState } = await import('@/shared/secondTicker');
  const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
  render(
    <>
      {Array.from({ length: 50 }, (_, index) => (
        <CacheTimerRing key={index} lastRequestAt={iso(-index * 1000)} ttlMs={300_000} />
      ))}
      <CacheTimerRing lastRequestAt={iso(-400_000)} ttlMs={300_000} hideWhenExpired />
      <CacheTimerRing lastRequestAt={iso(-400_000)} ttlMs={300_000} />
      <CacheTimerRing lastRequestAt={iso(-10_000)} ttlMs={300_000} working />
    </>,
  );

  assert.equal(setIntervalSpy.mock.calls.filter(([, ms]) => ms === 1000).length, 1, 'one interval for every ring');
  assert.equal(secondTickerState().listeners, 50, 'only the rings still counting listen');
  assert.equal(secondTickerState().running, true);
  setIntervalSpy.mockRestore();
});

test('a ring stops listening once its cache has expired, and the ticker stops with the last one', async () => {
  const { secondTickerState } = await import('@/shared/secondTicker');
  const { container } = render(<CacheTimerRing lastRequestAt={iso(-298_500)} ttlMs={300_000} />);
  assert.equal(secondTickerState().listeners, 1);

  act(() => { vi.advanceTimersByTime(2000); });
  assert.equal(ring(container)?.getAttribute('aria-label'), 'Cache scaduta');
  assert.equal(secondTickerState().listeners, 0);
  assert.equal(secondTickerState().running, false);
});
