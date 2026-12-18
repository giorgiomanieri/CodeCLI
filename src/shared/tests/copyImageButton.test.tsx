import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import CopyImageButton from '@/shared/components/CopyImageButton';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('puts the picture itself on the clipboard as PNG and says so', async () => {
  const write = vi.fn(async () => undefined);
  const items: Array<Record<string, unknown>> = [];
  vi.stubGlobal('ClipboardItem', class { constructor(item: Record<string, unknown>) { items.push(item); } });
  vi.stubGlobal('navigator', { clipboard: { write } });
  vi.stubGlobal('Image', class { src = ''; naturalWidth = 2; naturalHeight = 2; decode = async () => undefined; });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['x'], { type: 'image/png' })));
  render(<CopyImageButton src="blob:one" />);
  fireEvent.click(screen.getByRole('button', { name: 'imageZoom.copy' }));
  await screen.findByRole('button', { name: 'imageZoom.copied' });
  expect(write).toHaveBeenCalledOnce();
  expect(await items[0]['image/png']).toBeInstanceOf(Blob);
});

it('in the Android app hands the PNG to the phone, whose clipboard takes pictures from apps only', async () => {
  const sent: string[] = [];
  const bridge: { onmessage: ((event: { data: string }) => void) | null; postMessage: (message: string) => void } = {
    onmessage: null,
    postMessage: (message) => { sent.push(message); queueMicrotask(() => bridge.onmessage?.({ data: 'copied' })); },
  };
  vi.stubGlobal('codecliClipboard', bridge);
  vi.stubGlobal('ClipboardItem', undefined);
  vi.stubGlobal('Image', class { src = ''; naturalWidth = 2; naturalHeight = 2; decode = async () => undefined; });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['png'], { type: 'image/png' })));
  render(<CopyImageButton src="blob:one" />);
  fireEvent.click(screen.getByRole('button', { name: 'imageZoom.copy' }));
  await screen.findByRole('button', { name: 'imageZoom.copied' });
  expect(sent).toEqual([JSON.stringify({ data: btoa('png') })]);
});

it('says why when the browser offers no clipboard for pictures', async () => {
  vi.stubGlobal('ClipboardItem', undefined);
  render(<CopyImageButton src="blob:one" />);
  fireEvent.click(screen.getByRole('button'));
  expect((await screen.findByRole('alert')).textContent).toBe('imageZoom.copyFailed');
});
