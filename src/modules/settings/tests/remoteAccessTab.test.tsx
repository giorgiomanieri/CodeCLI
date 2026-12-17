import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import RemoteAccessSettingsTab from '@/modules/settings/tabs/RemoteAccessSettingsTab';
import type { RemoteAccessStatus } from '@/shared/types';

const server = vi.hoisted(() => ({ status: {} as Record<string, unknown>, enable: vi.fn() }));
const answer = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
vi.mock('@/shared/api', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  api: { cloudflareTunnel: { status: async () => answer({ state: 'not-installed' }) }, remoteAccess: { status: async () => answer(server.status), enable: server.enable } },
}));

const status = (fields: Partial<RemoteAccessStatus>) => ({ canInstall: true, isInstalling: false, hasInstallFailed: false, ...fields });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  await i18n.changeLanguage('it');
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('each step shows alone, and the tab follows what the person does elsewhere', async () => {
  server.status = status({ state: 'not-installed' });
  render(<RemoteAccessSettingsTab />);
  await settle();
  expect(screen.getByRole('button', { name: 'Installa' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Attiva' })).toBeNull();

  server.status = status({ state: 'signed-out', actionUrl: 'https://login.tailscale.com/a/1' });
  await settle(3000);
  expect(screen.getByRole('link', { name: 'Apri la pagina di Tailscale' }).getAttribute('href')).toBe('https://login.tailscale.com/a/1');
});

test('turning it on shows the address and its QR code', async () => {
  server.status = status({ state: 'off' });
  server.enable.mockImplementation(async () => {
    server.status = status({ state: 'on', url: 'https://pc.tail1234.ts.net' });
    return answer(server.status);
  });
  render(<RemoteAccessSettingsTab />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Attiva' }));
  await settle();
  expect(screen.getByText('https://pc.tail1234.ts.net')).toBeTruthy();
  expect(screen.getByTitle('Codice QR dell’indirizzo di CodeCLI')).toBeTruthy();
});

test('an action that fails says why, and the next reading does not hide it', async () => {
  server.status = status({ state: 'off' });
  server.enable.mockImplementation(async () => new Response(JSON.stringify({ error: { code: 'TAILSCALE_COMMAND_FAILED', message: 'serve: no' } }), { status: 502 }));
  render(<RemoteAccessSettingsTab />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Attiva' }));
  await settle(6000);
  expect(screen.getByRole('alert').textContent).toBe('serve: no');
});
