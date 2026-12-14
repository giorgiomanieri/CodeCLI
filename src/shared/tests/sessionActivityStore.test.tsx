import assert from 'node:assert/strict';

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import type { ServerEvent } from '@/shared/types';

/**
 * `useAllSessionActivity` / `useSessionActivity`: one websocket subscription
 * for every consumer, hydrated from `GET /api/claude-hooks/activity`, with
 * idle sessions absent from the map.
 */

let listener: ((event: ServerEvent) => void) | null = null;
const subscribe = vi.fn((fn: (event: ServerEvent) => void) => {
  listener = fn;
  return () => { listener = null; };
});
const authenticatedFetch = vi.fn();

vi.mock('@/shared/context/WebSocketContext', () => ({
  useWebSocket: () => ({ subscribe }),
}));
vi.mock('@/shared/api', () => ({
  authenticatedFetch: (...args: unknown[]) => authenticatedFetch(...args),
}));

const { useAllSessionActivity, useSessionActivity } = await import('@/shared/hooks/useSessionActivity');

beforeEach(() => {
  subscribe.mockClear();
  authenticatedFetch.mockReset();
  authenticatedFetch.mockResolvedValue({ ok: true, json: async () => ({ hydrated: { activity: 'thinking', since: 5 } }) });
});

afterEach(() => {
  listener = null;
});

const frame = (event: Record<string, unknown>) => act(() => { listener?.({ kind: 'session_activity', ...event } as ServerEvent); });

test('hydrates from the server and follows session_activity frames; idle removes the entry', async () => {
  const { result } = renderHook(() => ({ all: useAllSessionActivity(), one: useSessionActivity('s1') }));
  await waitFor(() => assert.equal(result.current.all.get('hydrated')?.activity, 'thinking'));
  assert.equal(result.current.one.activity, 'idle');

  frame({ sessionId: 's1', activity: 'tool', toolName: 'Bash', since: 10 });
  assert.deepEqual(result.current.one, { activity: 'tool', toolName: 'Bash', since: 10 });

  frame({ sessionId: 's1', activity: 'idle', since: 20 });
  assert.equal(result.current.one.activity, 'idle');
  assert.equal(result.current.all.has('s1'), false);
});

test('every consumer shares one subscription and one request', async () => {
  const first = renderHook(() => useSessionActivity('a'));
  const second = renderHook(() => useSessionActivity('b'));
  await waitFor(() => assert.equal(authenticatedFetch.mock.calls.length, 1));
  assert.equal(subscribe.mock.calls.length, 1);
  first.unmount();
  assert.notEqual(listener, null, 'still subscribed for the second consumer');
  second.unmount();
  assert.equal(listener, null);
});

test('no session id is idle', () => {
  const { result } = renderHook(() => useSessionActivity(undefined));
  assert.equal(result.current.activity, 'idle');
});
