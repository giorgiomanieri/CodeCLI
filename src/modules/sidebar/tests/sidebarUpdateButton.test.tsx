import assert from 'node:assert/strict';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, test, vi } from 'vitest';

import type { DesktopUpdateState } from '@/modules/sidebar/hooks/useDesktopUpdate';
import SidebarUpdateButton from '@/modules/sidebar/SidebarUpdateButton';

const t = ((key: string, values?: object) => `${key} ${Object.values(values ?? {}).join()}`.trim()) as unknown as TFunction;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('looks for updates, then offers the version found and shows the download', async () => {
  const idle: DesktopUpdateState = { version: null, currentVersion: '1.0.0', isBusy: false, progress: null };
  let change: (state: DesktopUpdateState) => void = () => {};
  const check = vi.fn();
  vi.stubGlobal('codecliDesktopUpdates', { getState: async () => idle, check, onChanged: (callback: typeof change) => { change = callback; return () => {}; } });
  render(<SidebarUpdateButton t={t} />);

  fireEvent.click(await screen.findByText('version.check'));
  assert.equal(check.mock.calls.length, 1);

  act(() => change({ ...idle, version: '2.0.0' }));
  fireEvent.click(screen.getByText('version.updateTo 2.0.0'));
  assert.equal(check.mock.calls.length, 2);

  act(() => change({ ...idle, version: '2.0.0', isBusy: true, progress: 0.42 }));
  assert.ok(screen.getByText('version.downloading 42'));
  assert.equal(screen.getByRole<HTMLButtonElement>('button').disabled, true);
});

test('is not there in a browser, which cannot update the app', () => {
  render(<SidebarUpdateButton t={t} />);
  assert.equal(screen.queryAllByRole('button').length, 0);
});
