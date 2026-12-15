// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import CodeModeToggle from '@/modules/claude-mods/CodeModeToggle';

const { codeMode, setCodeMode } = vi.hoisted(() => ({ codeMode: vi.fn(), setCodeMode: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/shared/api', () => ({
  api: { claudeMods: { codeMode, setCodeMode } },
  readApiErrorMessage: (body: { error?: string } | null) => body?.error ?? null,
}));

const answer = (enabled: boolean) => Promise.resolve(new Response(JSON.stringify({ data: { enabled } })));

afterEach(cleanup);

test('the switch shows how the next session starts and saves a change', async () => {
  codeMode.mockReturnValue(answer(true));
  setCodeMode.mockReturnValue(answer(false));
  render(<CodeModeToggle />);
  const toggle = await screen.findByRole('switch') as HTMLInputElement;
  expect(toggle.checked).toBe(true);
  fireEvent.click(toggle);
  expect(setCodeMode).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('codeMode.cancel'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(screen.getByText('codeMode.confirm'));
  await waitFor(() => expect(toggle.checked).toBe(false));
  expect(setCodeMode).toHaveBeenCalledWith(false, undefined);
});

test('a change the server refuses leaves the switch as it was', async () => {
  codeMode.mockReturnValue(answer(true));
  setCodeMode.mockResolvedValue(new Response(JSON.stringify({ error: 'disk full' }), { status: 500 }));
  render(<CodeModeToggle />);
  const toggle = await screen.findByRole('switch') as HTMLInputElement;
  fireEvent.click(toggle);
  fireEvent.click(screen.getByText('codeMode.confirm'));
  expect((await screen.findByRole('alert')).textContent).toBe('disk full');
  expect(toggle.checked).toBe(true);
});

test('in an open session the button changes that session alone and says when it takes effect', async () => {
  codeMode.mockReturnValue(answer(true));
  setCodeMode.mockReturnValue(answer(false));
  render(<CodeModeToggle sessionId="s1" />);
  const button = await screen.findByRole('switch');
  fireEvent.click(button);
  fireEvent.click(screen.getByText('codeMode.confirm'));
  expect((await screen.findByRole('status')).textContent).toBe('codeMode.changedOff');
  expect(button.getAttribute('aria-checked')).toBe('false');
  expect(setCodeMode).toHaveBeenLastCalledWith(false, 's1');
});

test('a session at work says that the change comes once Claude is done', async () => {
  codeMode.mockReturnValue(answer(true));
  setCodeMode.mockResolvedValue(new Response(JSON.stringify({ data: { enabled: false, isWaiting: true } })));
  render(<CodeModeToggle sessionId="s1" />);
  fireEvent.click(await screen.findByRole('switch'));
  fireEvent.click(screen.getByText('codeMode.confirm'));
  expect((await screen.findByRole('status')).textContent).toBe('codeMode.changedOffWhenDone');
});

test('an open session without Code Mode cannot turn it on, and says why', async () => {
  codeMode.mockReturnValue(answer(false));
  setCodeMode.mockClear();
  render(<CodeModeToggle sessionId="s1" />);
  fireEvent.click(await screen.findByRole('switch'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('codeMode.sessionCannotTurnOn');
  expect(setCodeMode).not.toHaveBeenCalled();
});
