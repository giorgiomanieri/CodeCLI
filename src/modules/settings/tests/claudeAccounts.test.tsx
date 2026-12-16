import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import ClaudeAccounts from '@/modules/settings/tabs/agents-settings/sections/content/ClaudeAccounts';
import type { ClaudeAccount } from '@/shared/types';

const mocks = vi.hoisted(() => ({
  claudeAccounts: vi.fn(),
  switchClaudeAccount: vi.fn(),
  removeClaudeAccount: vi.fn(),
  prepareClaudeLogin: vi.fn(),
}));

vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: { providers: mocks },
}));
vi.mock('@/modules/provider-auth', () => ({
  ProviderLoginModal: ({ customCommand, onClose }: { customCommand: string; onClose: () => void }) => (
    <button type="button" onClick={onClose}>{customCommand}</button>
  ),
}));

const account = (id: string, isActive: boolean, isExpired = false): ClaudeAccount =>
  ({ id, email: `${id}@example.com`, organization: 'Acme', plan: 'Max', isActive, isExpired });
const answer = (accounts: ClaudeAccount[], supported = true) =>
  Promise.resolve(new Response(JSON.stringify({ success: true, data: { supported, accounts } })));
const refusal = () => Promise.resolve(new Response(
  JSON.stringify({ success: false, error: { code: 'CLAUDE_ACCOUNT_BUSY', message: 'Claude is working in: Demo.' } }),
  { status: 409 },
));

const renderAccounts = () => render(
  <ClaudeAccounts textClass="" subtextClass="" buttonClass="" fallback={<span>login row</span>} />,
);

beforeEach(() => {
  mocks.claudeAccounts.mockImplementation(() => answer([account('ada', true), account('bob', false)]));
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

test('one click moves to another saved account', async () => {
  mocks.switchClaudeAccount.mockImplementation(() => {
    mocks.claudeAccounts.mockImplementation(() => answer([account('ada', false), account('bob', true)]));
    return answer([account('ada', false), account('bob', true)]);
  });
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Use bob@example.com' }));

  expect(await screen.findByRole('button', { name: 'Use ada@example.com' })).toBeTruthy();
  expect(mocks.switchClaudeAccount).toHaveBeenCalledExactlyOnceWith('bob');
});

test('a refused change says why and leaves the list as it was', async () => {
  mocks.switchClaudeAccount.mockImplementation(refusal);
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Use bob@example.com' }));

  expect((await screen.findByRole('alert')).textContent).toContain('Claude is working in');
  expect(screen.getByRole('button', { name: 'Use bob@example.com' })).toBeTruthy();
});

test('adding an account saves the one in use before the sign-in opens, and reads the list when it closes', async () => {
  mocks.prepareClaudeLogin.mockImplementation(() => answer([account('ada', true)]));
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));
  const terminal = await screen.findByRole('button', { name: 'claude auth login' });
  const reads = mocks.claudeAccounts.mock.calls.length;
  fireEvent.click(terminal);

  await waitFor(() => expect(mocks.claudeAccounts.mock.calls.length).toBeGreaterThan(reads));
  expect(screen.queryByRole('button', { name: 'claude auth login' })).toBeNull();
});

test('no sign-in opens while Claude works', async () => {
  mocks.prepareClaudeLogin.mockImplementation(refusal);
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Add account' }));

  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'claude auth login' })).toBeNull();
});

test('an expired account offers a sign-in in place of the switch', async () => {
  mocks.claudeAccounts.mockImplementation(() => answer([account('ada', true), account('bob', false, true)]));
  mocks.prepareClaudeLogin.mockImplementation(() => answer([account('ada', true)]));
  renderAccounts();

  fireEvent.click(await screen.findByRole('button', { name: 'Sign in again to bob@example.com' }));

  expect(await screen.findByRole('button', { name: 'claude auth login' })).toBeTruthy();
  expect(mocks.switchClaudeAccount).not.toHaveBeenCalled();
});

test('removing asks first', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  mocks.removeClaudeAccount.mockImplementation(() => answer([account('ada', true)]));
  renderAccounts();

  const remove = await screen.findByRole('button', { name: 'Remove bob@example.com' });
  fireEvent.click(remove);
  expect(mocks.removeClaudeAccount).not.toHaveBeenCalled();

  confirm.mockReturnValue(true);
  fireEvent.click(remove);
  await waitFor(() => expect(mocks.removeClaudeAccount).toHaveBeenCalledExactlyOnceWith('bob'));
});

test('where accounts cannot be switched, the plain login row stays', async () => {
  mocks.claudeAccounts.mockImplementation(() => answer([], false));
  renderAccounts();

  expect(await screen.findByText('login row')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
