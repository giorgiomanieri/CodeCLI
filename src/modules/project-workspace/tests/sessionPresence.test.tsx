import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { useSessionPresence } from '@/modules/project-workspace/hooks/useSessionPresence';

let isFocused = true;
beforeEach(() => {
  vi.useFakeTimers();
  isFocused = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => isFocused);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const start = (isConnected = true) => {
  const send = vi.fn();
  renderHook(() => useSessionPresence(isConnected, send));
  return { seen: () => send.mock.calls.map(([message]) => message.active), send };
};

test('input says the person is there, at most every 30 seconds', () => {
  const { seen, send } = start();
  expect(send).toHaveBeenCalledWith({ type: 'terminal-hooks.presence', active: true });
  window.dispatchEvent(new Event('keydown'));
  expect(seen()).toEqual([true]);
  vi.advanceTimersByTime(30_000);
  window.dispatchEvent(new Event('pointerdown'));
  window.dispatchEvent(new Event('wheel'));
  expect(seen()).toEqual([true, true]);
});

test('leaving the window says so at once, and coming back too', () => {
  const { seen } = start();
  isFocused = false;
  window.dispatchEvent(new Event('blur'));
  expect(seen()).toEqual([true, false]);
  isFocused = true;
  window.dispatchEvent(new Event('focus'));
  expect(seen()).toEqual([true, false, true]);
});

test('a window behind the others, or without a connection, says nothing', () => {
  isFocused = false;
  expect(start().seen()).toEqual([]);
  isFocused = true;
  expect(start(false).seen()).toEqual([]);
});
