import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import ProviderAccounts from '@/modules/settings/tabs/agents-settings/sections/content/ProviderAccounts';
import type { ProviderAccount } from '@/shared/types';

const mocks = vi.hoisted(() => ({
  accounts: vi.fn(),
  switchAccount: vi.fn(),
  removeAccount: vi.fn(),
  prepareLogin: vi.fn(),
  finishLogin: vi.fn(),
}));

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: { providers: mocks },
}));
vi.mock('@/modules/provider-auth', () => ({
  ProviderLoginModal: ({ customCommand, onClose, onComplete }: { customCommand: string; onClose: () => void; onComplete: (exitCode: number) => void }) => (
    <>
      <button type="button" onClick={onClose}>{customCommand}</button>
      <button type="button" onClick={() => onComplete(0)}>signed in</button>
      <button type="button" onClick={() => onComplete(1)}>failed</button>
    </>
  ),
}));

const account = (id: string, isActive: boolean, isExpired = false): ProviderAccount =>
  ({ id, email: `${id}@example.com`, organization: 'Acme', plan: 'Max', isActive, isExpired });
const answer = (accounts: ProviderAccount[], supported = true) =>
  Promise.resolve(new Response(JSON.stringify({ success: true, data: { supported, accounts } })));
const refusal = () => Promise.resolve(new Response(
  JSON.stringify({ success: false, error: { code: 'PROVIDER_ACCOUNT_BUSY', message: 'Claude is working in: Demo.' } }),
  { status: 409 },
));

const renderAccounts = (provider: 'claude' | 'codex' = 'claude') => render(
  <ProviderAccounts provider={provider} name="Agent" textClass="" subtextClass="" buttonClass="" fallback={<span>login row</span>} />,
);

beforeEach(() => {
  mocks.accounts.mockImplementation(() => answer([account('ada', true), account('bob', false)]));
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

test('one click moves to another saved account', async () => {
  mocks.switchAccount.mockImplementation(() => {
    mocks.accounts.mockImplementation(() => answer([account('ada', false), account('bob', true)]));
    return answer([account('ada', false), account('bob', true)]);
  });
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Use bob@example.com' }));

  expect(await screen.findByRole('button', { name: 'Use ada@example.com' })).toBeTruthy();
  expect(mocks.switchAccount).toHaveBeenCalledExactlyOnceWith('claude', 'bob');
});

test('a refused change says why and leaves the list as it was', async () => {
  mocks.switchAccount.mockImplementation(refusal);
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Use bob@example.com' }));

  expect((await screen.findByRole('alert')).textContent).toContain('Claude is working in');
  expect(screen.getByRole('button', { name: 'Use bob@example.com' })).toBeTruthy();
});

test.each([
  ['claude', 'claude auth login'],
  ['codex', 'codex login'],
] as const)('adding a %s account prepares the server, opens the sign-in, and says when it is over', async (provider, command) => {
  mocks.prepareLogin.mockImplementation(() => answer([account('ada', false)]));
  mocks.finishLogin.mockImplementation(() => answer([account('ada', false), account('eve', true)]));
  renderAccounts(provider);

  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
  const terminal = await screen.findByRole('button', { name: command });
  expect(mocks.prepareLogin).toHaveBeenCalledExactlyOnceWith(provider);
  expect(mocks.finishLogin).not.toHaveBeenCalled();
  fireEvent.click(terminal);

  await waitFor(() => expect(mocks.finishLogin).toHaveBeenCalledExactlyOnceWith(provider));
  expect(screen.queryByRole('button', { name: command })).toBeNull();
});

test('the sign-in window closes by itself once signed in, and stays to show what went wrong', async () => {
  mocks.prepareLogin.mockImplementation(() => answer([account('ada', false)]));
  mocks.finishLogin.mockImplementation(() => answer([account('ada', false), account('eve', true)]));
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
  fireEvent.click(await screen.findByRole('button', { name: 'failed' }));
  await waitFor(() => expect(mocks.finishLogin).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: 'claude auth login' }) === null).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: 'signed in' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'claude auth login' }) === null).toBe(true));
  expect(mocks.finishLogin).toHaveBeenCalledTimes(2);
});

test('no sign-in opens while Claude works', async () => {
  mocks.prepareLogin.mockImplementation(refusal);
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'claude auth login' })).toBeNull();
});

test('an expired account offers a sign-in in place of the switch', async () => {
  mocks.accounts.mockImplementation(() => answer([account('ada', true), account('bob', false, true)]));
  mocks.prepareLogin.mockImplementation(() => answer([account('ada', true)]));
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Sign in again to bob@example.com' }));

  expect(await screen.findByRole('button', { name: 'claude auth login' })).toBeTruthy();
  expect(mocks.switchAccount).not.toHaveBeenCalled();
});

test('removing asks first', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  mocks.removeAccount.mockImplementation(() => answer([account('ada', true)]));
  renderAccounts();

  const remove = await screen.findByRole('button', { name: 'Remove bob@example.com' });
  fireEvent.click(remove);
  expect(mocks.removeAccount).not.toHaveBeenCalled();

  confirm.mockReturnValue(true);
  fireEvent.click(remove);
  await waitFor(() => expect(mocks.removeAccount).toHaveBeenCalledExactlyOnceWith('claude', 'bob'));
});

test('where accounts cannot be switched, the plain login row stays', async () => {
  mocks.accounts.mockImplementation(() => answer([], false));
  renderAccounts();

  expect(await screen.findByText('login row')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
