import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { ChatMessage } from '@/shared/types';
import { terminalAttentionTarget } from '@/modules/chat/hooks/useTerminalAttention';
import { findClosingQuestion } from '@/modules/chat/utils/openQuestion';
import TerminalAttentionNotice from '@/modules/chat/composer/TerminalAttentionNotice';

/**
 * A permission request arrives while no device watches the session: the prompt
 * stays in the terminal, and the chat says so with a button that opens the
 * terminal panel.
 */

beforeEach(async () => {
  await i18n.changeLanguage('it');
});

afterEach(cleanup);

test('attentionWithoutCardShowsOpenTerminal: the banner says the terminal waits and offers Apri terminale', () => {
  render(
    <TerminalAttentionNotice
      attention={{ sessionId: 's', notificationType: 'permission_prompt', message: 'raw message' }}
      onShowShell={() => {}}
      onDismiss={() => {}}
    />,
  );
  screen.getByText('Il terminale aspetta un input');
  screen.getByRole('button', { name: 'Apri terminale' });
});

const alert = (notificationType: string) => ({ sessionId: 's', notificationType, message: '' });

test('the alert points to a question in the chat, else to the terminal, and a finished turn raises none', () => {
  assert.equal(terminalAttentionTarget(alert('permission_prompt'), [], false), 'terminal');
  assert.equal(terminalAttentionTarget(alert(''), [], false), 'terminal');
  assert.equal(terminalAttentionTarget(alert('idle_prompt'), [], false), null);
  assert.equal(terminalAttentionTarget(alert('idle_prompt'), [], true), 'chat');
  assert.equal(terminalAttentionTarget(alert('auth_success'), [], true), null);
  assert.equal(terminalAttentionTarget(alert('permission_prompt'), [{ requestId: 'r1' }], false), null);
  assert.equal(terminalAttentionTarget(null, [], true), null);
});

test('a question in the chat offers to go there, not to open the terminal', () => {
  const onShowQuestion = vi.fn();
  const onShowShell = vi.fn();
  render(<TerminalAttentionNotice attention={alert('idle_prompt')} onShowQuestion={onShowQuestion} onShowShell={onShowShell} onDismiss={() => {}} />);
  screen.getByText('Claude aspetta una tua risposta');
  fireEvent.click(screen.getByRole('button', { name: 'Vai alla domanda' }));
  assert.deepEqual([onShowQuestion.mock.calls.length, onShowShell.mock.calls.length], [1, 0]);
});

test('the alert says what Claude asks', () => {
  render(<TerminalAttentionNotice attention={alert('idle_prompt')} question="Quale avviso hai cliccato?" onShowQuestion={() => {}} onDismiss={() => {}} />);
  screen.getByText('Quale avviso hai cliccato?');
});

test('the closing question is read without the text around it', () => {
  const says = (content: string) => [{ type: 'assistant', content, timestamp: 1 }] as ChatMessage[];
  assert.equal(findClosingQuestion(says('Ho finito. **Quale avviso hai cliccato?** Mi basta uno screenshot.\n\nGrazie.'))?.text ?? null, 'Quale avviso hai cliccato?');
  assert.equal(findClosingQuestion(says('Fatto.'))?.text ?? null, null);
});

const isAsked = (messages: ChatMessage[]) => findClosingQuestion(messages) !== null;

test('only a question that closes the last message counts', () => {
  const says = (content: string, extra = {}) => ({ type: 'assistant', content, timestamp: 1, ...extra }) as ChatMessage;
  const user = { type: 'user', content: 'ok?', timestamp: 2 } as ChatMessage;
  assert.equal(isAsked([says('Vuoi che pubblichi?\n\n- sì\n- no')]), true);
  assert.equal(isAsked([says('Vuoi?'), says('penso', { isThinking: true })]), true);
  assert.equal(isAsked([says('Fatto.')]), false);
  assert.equal(isAsked([says('Vedi `a ? b : c` e https://x.it/?q=1')]), false);
  assert.equal(isAsked([says(`Perché? ${'x'.repeat(700)}`)]), false);
  assert.equal(isAsked([says('Vuoi?'), user]), false);
  assert.equal(isAsked([]), false);
});

test('clicking Apri terminale opens the terminal panel and dismisses the banner', () => {
  const onShowShell = vi.fn();
  const onDismiss = vi.fn();
  render(
    <TerminalAttentionNotice
      attention={{ sessionId: 's', notificationType: 'permission_prompt', message: '' }}
      onShowShell={onShowShell}
      onDismiss={onDismiss}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Apri terminale' }));
  assert.equal(onShowShell.mock.calls.length, 1);
  assert.equal(onDismiss.mock.calls.length, 1);
});
