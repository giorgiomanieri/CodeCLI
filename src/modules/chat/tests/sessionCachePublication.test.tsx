import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { useSessionCachePublication } from '@/modules/chat/hooks/useSessionCachePublication';
import { noteServerTime, publishSessionCache, resetServerClockOffset, useSessionCache } from '@/shared/sessionCache';

const NOW = new Date('2026-12-14T10:10:00.000Z');
const render = (props: { cache?: { lastRequestAt: string; ttlMs: number }; working: boolean }) =>
  renderHook((p: typeof props) => {
    useSessionCachePublication('s1', p.cache, p.working);
    return useSessionCache('s1');
  }, { initialProps: props });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  publishSessionCache('s1', null);
  resetServerClockOffset();
  vi.useRealTimers();
});

test('publishes the server timer, and forgets it when the chat goes away', () => {
  const cache = { lastRequestAt: '2026-12-14T10:08:00.000Z', ttlMs: 300_000 };
  const { result, unmount } = render({ cache, working: false });
  assert.deepEqual(result.current, { ...cache, working: false });
  unmount();
  const { result: after } = renderHook(() => useSessionCache('s1'));
  assert.equal(after.current, null);
});

test('when the agent goes from working to idle the timer restarts from now, before the history refresh lands', () => {
  const stale = { lastRequestAt: '2026-12-14T10:02:00.000Z', ttlMs: 300_000 };
  const { result, rerender } = render({ cache: stale, working: true });
  assert.equal(result.current?.working, true);

  act(() => { vi.setSystemTime(new Date('2026-12-14T10:10:30.000Z')); });
  rerender({ cache: stale, working: false });
  assert.equal(result.current?.working, false);
  assert.equal(result.current?.lastRequestAt, '2026-12-14T10:10:30.000Z');

  // The refresh lands with the response time, a little before the restart: the restart stays.
  rerender({ cache: { lastRequestAt: '2026-12-14T10:10:28.000Z', ttlMs: 300_000 }, working: false });
  assert.equal(result.current?.lastRequestAt, '2026-12-14T10:10:30.000Z');

  // A later request from the server wins.
  rerender({ cache: { lastRequestAt: '2026-12-14T10:12:00.000Z', ttlMs: 300_000 }, working: false });
  assert.equal(result.current?.lastRequestAt, '2026-12-14T10:12:00.000Z');
});

test('a session that was never working keeps the server value, and one with no value yet restarts with the default lifetime', () => {
  const { result } = render({ working: false });
  assert.equal(result.current, null);

  const withWork = render({ working: true });
  withWork.rerender({ working: false });
  assert.equal(withWork.result.current?.ttlMs, 3_600_000);
  assert.equal(withWork.result.current?.lastRequestAt, NOW.toISOString());
});

test('a restart is stored on the server clock when this device runs ahead of it', () => {
  noteServerTime(NOW.getTime() - 60_000); // the server is one minute behind this device
  const { result, rerender } = render({ working: true });
  rerender({ working: false });
  assert.equal(result.current?.lastRequestAt, new Date(NOW.getTime() - 60_000).toISOString());
});
