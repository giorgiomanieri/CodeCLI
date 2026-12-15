import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import OpenQuestionCard from '@/modules/chat/composer/OpenQuestionCard';
import { readOpenQuestion } from '@/modules/chat/utils/openQuestion';
import type { ChatMessage } from '@/shared/types';

afterEach(cleanup);

const ask = (content: string, extra = {}) => readOpenQuestion([{ type: 'assistant', content, timestamp: 1, ...extra } as ChatMessage]);
const labels = (content: string) => {
  const options = ask(content)?.options;
  return Array.isArray(options) ? options.map((option) => option.label) : options ?? null;
};

test('a yes or no question gets yes and no, with the whole question', () => {
  const question = ask('Fatto:\n- uno\n- due\n\nVuoi che faccia **commit** e push di `CodeCLI`?');
  assert.deepEqual(question, { id: '1', text: 'Vuoi che faccia commit e push di CodeCLI?', options: 'yes-no' });
  assert.equal(labels('Shall I proceed?'), 'yes-no');
  // The sentences before the question are in the message already.
  assert.equal(ask('Manca `a.ts`. Eseguo `npm start`. **Procedo con la 1.39.2?**')?.text, 'Procedo con la 1.39.2?');
  assert.equal(ask('Manca `a.ts`. Eseguo `npm start`. Procedo?')?.text, 'Eseguo npm start. Procedo?');
  assert.equal(ask('Uso un file, es. `a.ts`, va bene?')?.text, 'Uso un file, es. a.ts, va bene?');
  const listed = ask('Procedo?\n- commit\n- push');
  assert.equal(listed?.options, 'yes-no');
  assert.match(listed?.text ?? '', /commit[\s\S]*push/);
});

test('the list written with the question gives the options', () => {
  assert.deepEqual(ask('Quale preferisci?\n\n1. **Blu**: più sobrio\n2. **Rosso** — più vivo\n')?.options, [
    { label: 'Blu', description: 'più sobrio' }, { label: 'Rosso', description: 'più vivo' },
  ]);
  assert.deepEqual(labels('Ci sono due strade:\n\n- Riscrivere\n- Correggere\n\nQuale scegli?'), ['Riscrivere', 'Correggere']);
  assert.deepEqual(labels('Procedo?\n- Sì, subito\n- No, aspetta'), ['Sì, subito', 'No, aspetta']);
  assert.deepEqual(labels('Come vuoi procedere?\nA) Ora\nB) Dopo'), ['Ora', 'Dopo']);
});

test('no buttons when the answers are not clear', () => {
  for (const text of [
    'Fatto.', 'Come si chiama il file?', 'Vuoi il blu o il rosso?', 'Procedo? E pubblico?', 'Vuoi A?\nVuoi B?',
    'Vuoi che proceda?\n\nIntanto ho finito il resto.', 'Guarda `a ? b : c`', 'Di che colore lo vuoi?', 'Se va bene, quando parto?',
  ]) assert.equal(labels(text), null, text);
  assert.equal(ask('Procedo?', { isStreaming: true }), null);
  assert.equal(readOpenQuestion([{ type: 'assistant', content: 'Procedo?', timestamp: 1 }, { type: 'user', content: 'sì', timestamp: 2 }] as ChatMessage[]), null);
});

test('pressing a button sends that answer once', async () => {
  await i18n.changeLanguage('it');
  const onAnswer = vi.fn(() => new Promise<void>(() => undefined));
  const question = ask('Procedo?');
  assert.ok(question);
  render(<OpenQuestionCard question={question} onAnswer={onAnswer} onDismiss={() => undefined} />);
  screen.getByText('Procedo?');
  fireEvent.click(screen.getByRole('button', { name: 'Sì' }));
  fireEvent.click(screen.getByRole('button', { name: 'No' }));
  assert.deepEqual(onAnswer.mock.calls, [['Sì']]);
});
