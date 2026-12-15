import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/shared/context/ThemeContext', () => ({ useTheme: () => ({ isDarkMode: true }) }));
vi.mock('@/shared/context/AppearanceContext', () => ({
  useAppearance: () => ({ prefs: { palette: 'avorio', fonts: { terminal: { family: 'x', size: 13 } } } }),
}));
vi.mock('@/modules/shell', () => ({ Shell: () => null, getTerminalTheme: () => ({ background: '#000000', foreground: '#ffffff', red: '#cd3131' }) }));

import type { ShellInputBridge, TuiMods } from '@/shared/types';
import { TerminalModsPane } from '@/modules/chat/terminal-mods/TerminalMods';

afterEach(cleanup);

test('the pane of a mod shows with its colours, and a click reaches the same cell of the terminal', () => {
  const sendTuiMouse = vi.fn();
  const mods: TuiMods = {
    bands: null,
    pane: { row: 0, col: 100, cols: 40, rows: [[{ text: 'Riga', bg: '#262626' }, { text: 'Titolo', fg: 'ansi1', bold: true }], [{ text: '[ Hide ]', fg: '#46a758' }]] },
  };
  const bridge = { subscribe: () => () => undefined, getTuiMods: () => mods, sendTuiMouse } as unknown as ShellInputBridge;
  render(<TerminalModsPane bridge={bridge} />);

  expect(screen.getByText('Titolo').style.color).toBe('rgb(205, 49, 49)');
  expect(screen.getByText('[ Hide ]').style.color).toBe('rgb(70, 167, 88)');
  const region = screen.getByRole('group');
  expect((region.parentElement as HTMLElement).style.color).toBe('rgb(212, 212, 212)');
  region.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 40, right: 410, bottom: 60, x: 10, y: 20, toJSON: () => '' });
  fireEvent.click(region, { clientX: 35, clientY: 50 });
  expect(sendTuiMouse).toHaveBeenCalledWith(102, 1, 'click');
});
