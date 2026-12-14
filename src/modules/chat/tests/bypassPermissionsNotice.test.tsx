import assert from 'node:assert/strict';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test } from 'vitest';

import { i18n } from '@/modules/i18n';
import BypassPermissionsNotice from '@/modules/chat/composer/BypassPermissionsNotice';
import { getClaudeSettings, saveClaudePermissions } from '@/modules/chat/utils/chatStorage';

/**
 * With "skip permissions" on, the terminal answers some questions by itself and others never
 * reach the chat: the chat says so for as long as it is on, and offers to switch it off.
 */

beforeEach(async () => {
  await i18n.changeLanguage('it');
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test('shown while skip-permissions is on; its button switches it off and the notice goes', () => {
  saveClaudePermissions({ allowedTools: ['Read'], disallowedTools: [], skipPermissions: true });
  render(<BypassPermissionsNotice />);

  screen.getByText('Modalità senza conferme attiva: alcune domande potrebbero comparire solo nel terminale');
  fireEvent.click(screen.getByRole('button', { name: 'Disattiva' }));

  assert.equal(getClaudeSettings().skipPermissions, false);
  assert.deepEqual(getClaudeSettings().allowedTools, ['Read'], 'the rest of the permissions stays');
  assert.equal(screen.queryByText(/Modalità senza conferme attiva/), null);
});

test('hidden while it is off, and shown as soon as it is switched on elsewhere', () => {
  saveClaudePermissions({ allowedTools: [], disallowedTools: [], skipPermissions: false });
  render(<BypassPermissionsNotice />);
  assert.equal(screen.queryByText(/Modalità senza conferme attiva/), null);

  act(() => { saveClaudePermissions({ allowedTools: [], disallowedTools: [], skipPermissions: true }); });
  screen.getByText(/Modalità senza conferme attiva/);
});
