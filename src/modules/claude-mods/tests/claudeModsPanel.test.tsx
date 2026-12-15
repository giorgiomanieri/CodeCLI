import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import { ClaudeModsPanel } from '@/modules/claude-mods';

const BAND = { id: 'band@kit', name: 'Band', marketplace: 'kit', version: '1.0.0', description: 'A band', enabled: true, scope: 'user' };

const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('a mod is listed and its switch turns it off', async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    answer({ success: true, data: { mods: [{ ...BAND, enabled: init?.method !== 'PUT' }] } }));
  vi.stubGlobal('fetch', fetchMock);
  render(<ClaudeModsPanel />);

  const toggle = await screen.findByRole('switch') as HTMLInputElement;
  expect(toggle.checked).toBe(true);
  fireEvent.click(toggle);

  await waitFor(() => expect((screen.getByRole('switch') as HTMLInputElement).disabled).toBe(false));
  expect((screen.getByRole('switch') as HTMLInputElement).checked).toBe(false);
  const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(put?.[0]).toBe('/api/claude-mods/band%40kit/enabled');
  expect(put?.[1]?.body).toBe('{"enabled":false}');
});

test('a failure is shown', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => answer({ success: false, error: { code: 'X', message: 'Claude Code could not be started' } }, 502)));
  render(<ClaudeModsPanel />);
  expect((await screen.findByRole('alert')).textContent).toBe('Claude Code could not be started');
});
