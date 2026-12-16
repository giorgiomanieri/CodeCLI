import { render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import '@/modules/i18n';
import AccountContent from '@/modules/settings/tabs/agents-settings/sections/content/AccountContent';
import type { ProviderAuthStatus } from '@/shared/types';

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: {
    providers: {
      cliStatus: () => new Promise<Response>(() => {}),
      accounts: () => Promise.resolve(new Response(JSON.stringify({ success: true, data: { supported: true, accounts: [] } }))),
    },
  },
}));

const apiKey: ProviderAuthStatus = { authenticated: true, email: 'API Key Auth', method: 'api_key', error: null, loading: false };

test('Codex with an API key still offers its accounts, since the key is one of them', async () => {
  render(<AccountContent agent="codex" authStatus={apiKey} onLogin={() => {}} />);
  expect(await screen.findByTestId('provider-accounts')).toBeTruthy();
});

test('Claude with an API key offers none, since the key wins over any login', async () => {
  render(<AccountContent agent="claude" authStatus={apiKey} onLogin={() => {}} />);
  await Promise.resolve();
  expect(screen.queryByTestId('provider-accounts')).toBeNull();
  expect(screen.queryByRole('button', { name: /login/i })).toBeNull();
});

test('changing agent leaves one CLI version row and one accounts panel', async () => {
  const status: ProviderAuthStatus = { ...apiKey, email: 'ada@example.com', method: 'credentials_file' };
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { rerender } = render(<AccountContent agent="claude" authStatus={status} onLogin={() => {}} />);
  for (const agent of ['codex', 'claude', 'codex'] as const) {
    rerender(<AccountContent agent={agent} authStatus={{ ...status }} onLogin={() => {}} />);
    await screen.findByTestId('provider-accounts');
  }
  expect(screen.getAllByTestId('provider-accounts').length).toBe(1);
  expect(errors.mock.calls.filter(([message]) => String(message).includes('same key')).length).toBe(0);
  errors.mockRestore();
});
