import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { usePhoneNotificationsSeen } from '@/modules/project-workspace/hooks/usePhoneNotificationsSeen';

const { phoneNotificationsSeen, isAndroidApp } = vi.hoisted(() => ({ phoneNotificationsSeen: vi.fn(), isAndroidApp: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { settings: { phoneNotificationsSeen } } }));
vi.mock('@/shared/authToken', () => ({ isAndroidApp }));

let hasFocus = true;
beforeEach(() => {
  vi.useFakeTimers();
  hasFocus = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus);
  phoneNotificationsSeen.mockReset().mockResolvedValue({ ok: true });
  isAndroidApp.mockReset().mockReturnValue(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test('reports the session when it opens, and again on a click a while later', () => {
  renderHook(() => usePhoneNotificationsSeen('s1'));
  expect(phoneNotificationsSeen).toHaveBeenCalledWith('s1');
  window.dispatchEvent(new Event('pointerdown'));
  expect(phoneNotificationsSeen).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(3000);
  window.dispatchEvent(new Event('pointerdown'));
  expect(phoneNotificationsSeen).toHaveBeenCalledTimes(2);
});

test('a window in the background reports nothing until it comes to the front', () => {
  hasFocus = false;
  renderHook(() => usePhoneNotificationsSeen('s1'));
  expect(phoneNotificationsSeen).not.toHaveBeenCalled();
  hasFocus = true;
  window.dispatchEvent(new Event('focus'));
  expect(phoneNotificationsSeen).toHaveBeenCalledWith('s1');
});

test('no session or the Android app reports nothing', () => {
  renderHook(() => usePhoneNotificationsSeen(null));
  isAndroidApp.mockReturnValue(true);
  renderHook(() => usePhoneNotificationsSeen('s1'));
  expect(phoneNotificationsSeen).not.toHaveBeenCalled();
});
