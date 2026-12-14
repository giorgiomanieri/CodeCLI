import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { shouldShowTerminalAttention } from '@/modules/chat/hooks/useTerminalAttention';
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

test('the same banner text for an idle prompt or any other notification', () => {
  for (const notificationType of ['idle_prompt', 'auth_success', '']) {
    const { unmount } = render(
      <TerminalAttentionNotice attention={{ sessionId: 's', notificationType, message: 'x' }} onShowShell={() => {}} onDismiss={() => {}} />,
    );
    screen.getByText('Il terminale aspetta un input');
    unmount();
  }
});

test('the banner is hidden while a permission card is pending in the chat', () => {
  const attention = { sessionId: 's', notificationType: 'permission_prompt', message: '' };
  assert.equal(shouldShowTerminalAttention(attention, []), true);
  assert.equal(shouldShowTerminalAttention(attention, [{ requestId: 'r1' }]), false);
  assert.equal(shouldShowTerminalAttention(null, []), false);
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
