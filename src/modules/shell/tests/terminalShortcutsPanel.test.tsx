// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import TerminalShortcutsPanel, { type TerminalKind } from '@/modules/shell/TerminalShortcutsPanel';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.replace('terminalShortcuts.', '') }) }));

afterEach(cleanup);

function renderPanel(kind: TerminalKind) {
  const send = vi.fn();
  const socket = { readyState: WebSocket.OPEN, send } as unknown as WebSocket;
  render(<TerminalShortcutsPanel wsRef={{ current: socket }} terminalRef={{ current: null }} isConnected kind={kind} />);
  return () => send.mock.calls.map(([message]) => JSON.parse(message).data);
}

test('a button sends the key of its function', () => {
  const sent = renderPanel('claude');
  fireEvent.click(screen.getByRole('button', { name: 'interrupt' }));
  fireEvent.click(screen.getByRole('button', { name: 'changeMode' }));
  expect(sent()).toEqual(['\x1b', '\x1b[Z']);
});

test('arrows, tasks, completion and paste have no button', () => {
  renderPanel('claude');
  expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')))
    .toEqual(['confirm', 'interrupt', 'changeMode', 'details', 'background', 'cancel', 'scrollDown']);
});

test("a plain terminal has its own functions and none of Claude's", () => {
  const sent = renderPanel('plain');
  expect(screen.queryByRole('button', { name: 'changeMode' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'stopCommand' }));
  expect(sent()).toEqual(['\x03']);
});
