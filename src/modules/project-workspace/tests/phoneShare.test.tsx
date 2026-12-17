import { renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { usePhoneShare } from '@/modules/project-workspace/hooks/usePhoneShare';

type Bridge = { postMessage: (message: string) => void; onmessage: ((event: { data: string }) => void) | null };

const photo = (name: string, text: string, remaining: number) => ({
  data: JSON.stringify({ name, type: 'image/jpeg', data: btoa(text), remaining }),
});

afterEach(() => { vi.unstubAllGlobals(); });

test('photos shared with the Android app are attached together, as files', async () => {
  const bridge: Bridge = { postMessage: vi.fn(), onmessage: null };
  vi.stubGlobal('codecliShare', bridge);
  const onFiles = vi.fn();
  const view = renderHook(() => usePhoneShare(onFiles));
  expect(bridge.postMessage).toHaveBeenLastCalledWith('ready');

  bridge.onmessage?.(photo('a.jpg', 'uno', 2));
  // One the phone could not read.
  bridge.onmessage?.(photo('b.jpg', '', 1));
  expect(onFiles).not.toHaveBeenCalled();
  bridge.onmessage?.(photo('c.jpg', 'tre', 0));
  expect(onFiles).toHaveBeenCalledTimes(1);
  const files = onFiles.mock.calls[0][0] as File[];
  expect(files.map((file) => [file.name, file.type, file.size])).toEqual([['a.jpg', 'image/jpeg', 3], ['c.jpg', 'image/jpeg', 3]]);

  view.unmount();
  expect(bridge.postMessage).toHaveBeenLastCalledWith('gone');
});

test('in a browser nothing happens', () => {
  expect(() => renderHook(() => usePhoneShare(vi.fn())).unmount()).not.toThrow();
});
