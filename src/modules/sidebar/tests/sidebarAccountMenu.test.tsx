import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import SidebarAccountMenu from '@/modules/sidebar/SidebarAccountMenu';
import type { ClaudeAccount } from '@/shared/types';

const mocks = vi.hoisted(() => ({ claudeAccounts: vi.fn(), switchClaudeAccount: vi.fn() }));
vi.mock('@/shared/api', async (importOriginal) => ({
  ...await importOriginal<Record<string, unknown>>(),
  api: { providers: mocks },
}));

const account = (id: string, isActive: boolean): ClaudeAccount =>
  ({ id, email: `${id}@example.com`, organization: null, plan: 'Max', isActive, isExpired: false });
const answer = (accounts: ClaudeAccount[]) =>
  Promise.resolve(new Response(JSON.stringify({ success: true, data: { supported: true, accounts } })));
const t = i18n.getFixedT('en', 'sidebar');

beforeEach(() => vi.resetAllMocks());

test('shows nothing with a single account', async () => {
  mocks.claudeAccounts.mockImplementation(() => answer([account('ada', true)]));
  const { container } = render(<SidebarAccountMenu onShowSettings={() => {}} t={t} />);
  await waitFor(() => expect(mocks.claudeAccounts).toHaveBeenCalled());
  expect(container.childElementCount).toBe(0);
});

test('names the account in use and switches from its menu', async () => {
  mocks.claudeAccounts.mockImplementation(() => answer([account('ada', true), account('bob', false)]));
  mocks.switchClaudeAccount.mockImplementation(() => {
    mocks.claudeAccounts.mockImplementation(() => answer([account('ada', false), account('bob', true)]));
    return answer([account('ada', false), account('bob', true)]);
  });
  render(<SidebarAccountMenu onShowSettings={() => {}} t={t} />);

  fireEvent.click(await screen.findByRole('button', { name: 'Claude account: ada@example.com' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /bob@example.com/ }));

  expect(await screen.findByRole('button', { name: 'Claude account: bob@example.com' })).toBeTruthy();
  expect(mocks.switchClaudeAccount).toHaveBeenCalledExactlyOnceWith('bob');
});
