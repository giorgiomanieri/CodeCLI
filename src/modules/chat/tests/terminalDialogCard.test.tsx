import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import TerminalDialogCard from '@/modules/chat/composer/TerminalDialogCard';
import { i18n } from '@/modules/i18n';
import type { TuiDialog } from '@/shared/types';

const TRUST: TuiDialog = {
  id: 'dialog-1',
  body: [
    'Accessing workspace:',
    'C:\\work',
    "Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team). If not, take a moment to review what's in this folder first.",
    'Something new nobody translated',
  ],
  options: [{ label: 'No, exit', selected: true }, { label: 'Yes, I trust this folder', selected: false }],
};

beforeEach(async () => { await i18n.changeLanguage('it'); });
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
});

test('the terminal dialog is shown in the app language, and unknown texts as they are', () => {
  render(<TerminalDialogCard dialog={TRUST} onAnswer={vi.fn()} />);

  expect(screen.getByText('Il terminale chiede una conferma')).toBeTruthy();
  expect(screen.getByText(/^Controllo di sicurezza/)).toBeTruthy();
  expect(screen.getByText('C:\\work')).toBeTruthy();
  expect(screen.getByText('Something new nobody translated')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'No, esci' })).toBeTruthy();
});

test('a button answers with its option, once', async () => {
  const onAnswer = vi.fn(() => Promise.resolve(true));
  render(<TerminalDialogCard dialog={TRUST} onAnswer={onAnswer} />);

  const yes = screen.getByRole('button', { name: 'Sì, mi fido di questa cartella' });
  fireEvent.click(yes);
  fireEvent.click(yes);
  await waitFor(() => expect(onAnswer).toHaveBeenCalledTimes(1));
  expect(onAnswer).toHaveBeenCalledWith('dialog-1', 1);
});

test('the free answer of a question opens the terminal, where it is typed', () => {
  const onAnswer = vi.fn();
  const onShowShell = vi.fn();
  const question: TuiDialog = { id: 'q', body: ['Che cosa facciamo?'], options: [{ label: 'Ovunque', selected: true }, { label: 'Type something.', selected: false }] };
  render(<TerminalDialogCard dialog={question} onAnswer={onAnswer} onShowShell={onShowShell} />);

  fireEvent.click(screen.getByRole('button', { name: 'Rispondi nel terminale' }));
  expect(onShowShell).toHaveBeenCalledTimes(1);
  expect(onAnswer).not.toHaveBeenCalled();
});

test('an answer that did not arrive says so and can be given again', async () => {
  render(<TerminalDialogCard dialog={{ ...TRUST, options: [] }} onAnswer={() => Promise.resolve(false)} />);

  const button = screen.getByRole('button', { name: 'Continua' }) as HTMLButtonElement;
  fireEvent.click(button);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(button.disabled).toBe(false);
});
