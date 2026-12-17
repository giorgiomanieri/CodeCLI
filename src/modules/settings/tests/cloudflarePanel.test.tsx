import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import RemoteAccessSettingsTab from '@/modules/settings/tabs/RemoteAccessSettingsTab';
import type { CloudflareTunnelStatus, PairedPhone } from '@/shared/types';

const server = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  phones: [] as unknown[],
  createAddress: vi.fn(),
  signIn: vi.fn(),
  disconnect: vi.fn(),
  remove: vi.fn(),
}));
const answer = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
const refusal = (code: string, message: string) => new Response(JSON.stringify({ error: { code, message } }), { status: 409 });
vi.mock('@/shared/api', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  api: {
    remoteAccess: { status: async () => answer({ state: 'not-installed', canInstall: true, isInstalling: false, hasInstallFailed: false }) },
    cloudflareTunnel: { status: async () => answer(server.status), createAddress: server.createAddress, signIn: server.signIn, remove: server.remove },
    phones: {
      list: async () => answer(server.phones),
      createPairing: async () => answer({ uri: 'codecli://pair?host=codecli.example.it&code=abc', expiresAt: Date.now() + 5 * 60_000 }),
      disconnect: server.disconnect,
    },
  },
}));

const status = (fields: Partial<CloudflareTunnelStatus>) => ({ canInstall: true, isInstalling: false, hasInstallFailed: false, isRunElsewhere: false, ...fields });
const phone = (fields: Partial<PairedPhone>): PairedPhone => ({ id: 'p1', name: 'Pixel 9', createdAt: '2026-12-17T10:00:00Z', lastSeenAt: null, hasNotifications: true, ...fields });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (name: string) => screen.queryByRole('button', { name });
const PAIRING_QR = 'Codice QR per collegare il telefono';

const open = async () => {
  render(<RemoteAccessSettingsTab />);
  await settle();
};
const openCloudflare = async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Cloudflare' }));
  await settle();
};

beforeEach(async () => {
  await i18n.changeLanguage('it');
  vi.useFakeTimers();
  server.phones = [];
  server.status = status({ state: 'on', hostname: 'codecli.example.it' });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('it opens on Tailscale until Cloudflare has an address', async () => {
  server.status = status({ state: 'no-address' });
  await open();
  expect(screen.getByText('Installa Tailscale su questo computer')).toBeTruthy();
  cleanup();
  server.status = status({ state: 'off', hostname: 'codecli.example.it' });
  await open();
  expect(screen.getByText('codecli.example.it')).toBeTruthy();
});

test('each step shows alone and follows what happens elsewhere', async () => {
  server.status = status({ state: 'not-installed' });
  await openCloudflare();
  expect(button('Installa')).toBeTruthy();
  server.status = status({ state: 'signed-out', actionUrl: 'https://dash.cloudflare.com/argotunnel?x=1' });
  await settle(3000);
  expect(button('Installa')).toBeNull();
  expect(screen.getByRole('link', { name: 'Apri la pagina di Cloudflare' }).getAttribute('href')).toBe('https://dash.cloudflare.com/argotunnel?x=1');
  server.status = status({ state: 'no-address' });
  await settle(3000);
  expect(screen.getByRole('textbox', { name: 'Indirizzo' })).toBeTruthy();
});

test('a name taken says so and keeps what was typed', async () => {
  server.status = status({ state: 'no-address' });
  server.createAddress.mockImplementation(async () => refusal('CLOUDFLARE_NAME_TAKEN', 'taken'));
  await openCloudflare();
  fireEvent.change(screen.getByRole('textbox', { name: 'Indirizzo' }), { target: { value: 'codecli.example.it' } });
  fireEvent.click(screen.getByRole('button', { name: 'Crea l’indirizzo' }));
  await settle();
  expect(server.createAddress).toHaveBeenCalledWith('codecli.example.it');
  expect(screen.getByRole('alert').textContent).toBe('Questo nome è già in uso su Cloudflare: scegline un altro.');
  expect((screen.getByRole('textbox', { name: 'Indirizzo' }) as HTMLInputElement).value).toBe('codecli.example.it');
});

test('the pairing code goes away when it is used or expires', async () => {
  await open();
  expect(screen.queryByTitle(PAIRING_QR)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Collega un telefono' }));
  await settle();
  expect(screen.getByTitle(PAIRING_QR)).toBeTruthy();
  server.phones = [phone({})];
  await settle(3000);
  expect(screen.queryByTitle(PAIRING_QR)).toBeNull();
  expect(screen.getByText('Pixel 9')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Collega un telefono' }));
  await settle(4 * 60_000);
  expect(screen.getByTitle(PAIRING_QR)).toBeTruthy();
  await settle(61_000);
  expect(screen.queryByTitle(PAIRING_QR)).toBeNull();
});

test('disconnecting asks first, and so does removing', async () => {
  server.phones = [phone({})];
  server.disconnect.mockImplementation(async () => answer([]));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Scollega Pixel 9' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rimuovi configurazione' }));
  await settle();
  expect(confirm.mock.calls[1][0]).toContain('codecli.example.it');
  expect([server.disconnect.mock.calls.length, server.remove.mock.calls.length]).toEqual([0, 0]);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Scollega Pixel 9' }));
  await settle();
  expect(server.disconnect).toHaveBeenCalledWith('p1');
  expect(screen.queryByText('Pixel 9')).toBeNull();
});

test('the startup box shows only in the desktop app', async () => {
  await open();
  expect(screen.queryByRole('switch', { name: 'Avvia CodeCLI con il computer' })).toBeNull();
  cleanup();
  const set = vi.fn(async (isEnabled: boolean) => isEnabled);
  vi.stubGlobal('codecliDesktopStartup', { get: async () => false, set });
  await open();
  const startup = screen.getByRole('switch', { name: 'Avvia CodeCLI con il computer' });
  fireEvent.click(startup);
  await settle();
  expect(set).toHaveBeenCalledWith(true);
  expect(startup.getAttribute('aria-checked')).toBe('true');
});

test('in the Android app it says where to change this', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 CodeCLI-Android/1');
  await open();
  expect(screen.getByText('Questa pagina si usa dal computer.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
