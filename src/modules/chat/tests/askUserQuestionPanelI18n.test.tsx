import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test } from 'vitest';

import { i18n } from '@/modules/i18n';
import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import type { PendingPermissionRequest } from '@/shared/types';

/** The question card speaks the app's language: its hints and buttons are translated. */

const request = {
  requestId: 'q1',
  toolName: 'AskUserQuestion',
  sessionId: 's1',
  input: {
    questions: [
      { question: 'Quali linguaggi?', header: 'Linguaggi', multiSelect: true, options: [{ label: 'TypeScript' }, { label: 'Rust' }] },
      { question: 'Quale editor?', header: 'Editor', multiSelect: false, options: [{ label: 'VS Code' }, { label: 'Vim' }] },
    ],
  },
} as unknown as PendingPermissionRequest;

const renderCard = () => render(<AskUserQuestionPanel request={request} onDecision={() => {}} />);

beforeEach(async () => { await i18n.changeLanguage('it'); });
afterEach(async () => { cleanup(); await i18n.changeLanguage('en'); });

test('in Italian the multi-select hint, "Other", Next, Back and Submit are translated', () => {
  renderCard();
  screen.getByText('Seleziona tutte quelle valide');
  screen.getByText('Altro...');
  assert.equal(screen.queryByText('Select all that apply'), null);
  assert.equal(screen.queryByText('Other...'), null);

  fireEvent.click(screen.getByRole('button', { name: /Avanti/ }));
  screen.getByRole('button', { name: /Indietro/ });
  screen.getByRole('button', { name: /Invia/ });
});

test('in English they read as before', async () => {
  await i18n.changeLanguage('en');
  renderCard();
  screen.getByText('Select all that apply');
  screen.getByText('Other...');
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  screen.getByRole('button', { name: /Back/ });
  screen.getByRole('button', { name: /Submit/ });
});
