import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import SidebarAccountMenu from '@/modules/sidebar/SidebarAccountMenu';
import type { ProviderAccount } from '@/shared/types';

const mocks = vi.hoisted(() => ({ accounts: vi.fn(), switchAccount: vi.fn() }));
vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: { providers: mocks },
}));

const account = (id: string, isActive: boolean): ProviderAccount =>
  ({ id, email: `${id}@example.com`, organization: null, plan: 'Max', isActive, isExpired: false });
const answer = (accounts: ProviderAccount[]) =>
  Promise.resolve(new Response(JSON.stringify({ success: true, data: { supported: true, accounts } })));
const t = i18n.getFixedT('en', 'sidebar');

beforeEach(() => vi.resetAllMocks());

test('shows nothing before the first sign-in', async () => {
  mocks.accounts.mockImplementation(() => answer([]));
  const { container } = render(<SidebarAccountMenu provider="codex" onShowSettings={() => {}} t={t} />);
  await waitFor(() => expect(mocks.accounts).toHaveBeenCalled());
  expect(container.childElementCount).toBe(0);
});

test('names a single account and leads to where others are added', async () => {
  mocks.accounts.mockImplementation(() => answer([account('ada', true)]));
  const onShowSettings = vi.fn();
  render(<SidebarAccountMenu provider="claude" onShowSettings={onShowSettings} t={t} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Claude account: ada@example.com' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Manage accounts' }));

  expect(onShowSettings).toHaveBeenCalledOnce();
});

test('names the account in use and switches from its menu', async () => {
  mocks.accounts.mockImplementation(() => answer([account('ada', true), account('bob', false)]));
  mocks.switchAccount.mockImplementation(() => {
    mocks.accounts.mockImplementation(() => answer([account('ada', false), account('bob', true)]));
    return answer([account('ada', false), account('bob', true)]);
  });
  render(<SidebarAccountMenu provider="codex" onShowSettings={() => {}} t={t} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Codex account: ada@example.com' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /bob@example.com/ }));

  expect(await screen.findByRole('button', { name: 'Codex account: bob@example.com' })).toBeTruthy();
  expect(mocks.switchAccount).toHaveBeenCalledExactlyOnceWith('codex', 'bob');
});
