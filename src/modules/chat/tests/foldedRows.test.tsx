import assert from 'node:assert/strict';

import { render } from '@testing-library/react';
import { test } from 'vitest';

import '@/modules/i18n';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { ChatMessage } from '@/shared/types';

/** What a row folds away and what it shows at once. */

const renderRow = (message: Partial<ChatMessage>) => render(
  <UiPreferencesProvider>
    <MessageComponent
      message={{ type: 'assistant', content: '', timestamp: '2026-12-15T10:00:00.000Z', ...message }}
      prevMessage={null}
      createDiff={() => []}
      provider="claude"
      showThinking
    />
  </UiPreferencesProvider>,
);

test('a compaction is one closed row that opens its summary', () => {
  const { container, getByText } = renderRow({ content: 'Compacted · auto', compact: { phase: 'done' }, compactSummary: 'The summary body' });

  const row = container.querySelector('details');
  assert.equal(row?.open, false);
  assert.ok(row?.contains(getByText('The summary body')));
  assert.ok(!row?.querySelector('summary')?.contains(getByText('The summary body')));
  assert.equal(container.querySelectorAll('details').length, 1);
});

test('reasoning is shown in full, with nothing to open', () => {
  for (const message of [{ isThinking: true, content: 'Weighing it up' }, { content: 'Answer', reasoning: 'Weighing it up' }]) {
    const { container, getByText, unmount } = renderRow(message);
    assert.ok(getByText('Weighing it up'));
    assert.equal(container.querySelector('details, [aria-expanded]'), null);
    unmount();
  }
});
