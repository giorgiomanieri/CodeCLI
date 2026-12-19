import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import '@/modules/i18n';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';
import { buildConversationExcerpt } from '@/modules/chat/utils/conversationExcerpt';
import type { ChatMessage } from '@/shared/types';

afterEach(cleanup);

const openModels = () => {
  fireEvent.click(screen.getByRole('button', { name: /model/i }));
  // The menu's row that opens the model list, not the trigger button.
  fireEvent.click(screen.getAllByText('Opus 5.5')[1]);
};

test('the model menu lists the other agent\'s models, which start a new session under it', () => {
  const onSelectModel = vi.fn();
  const onOther = vi.fn();
  render(
    <ComposerModelMenu
      effort="default"
      effortOptions={[]}
      onSelectEffort={() => {}}
      model="opus"
      modelOptions={[{ value: 'opus', label: 'Opus 5.5' }]}
      onSelectModel={onSelectModel}
      modelsLoading={false}
      otherProviders={[{ provider: 'codex', name: 'OpenAI Codex', options: [{ value: 'gpt-5.5', label: 'GPT-5.5' }] }]}
      onSelectOtherProviderModel={onOther}
    />,
  );
  openModels();
  screen.getByText('OpenAI Codex · new session');
  fireEvent.click(screen.getByText('GPT-5.5'));
  assert.deepEqual(onOther.mock.calls, [['codex', 'gpt-5.5']]);
  assert.equal(onSelectModel.mock.calls.length, 0);
});

test('without a handler the other agent is not offered', () => {
  render(
    <ComposerModelMenu
      effort="default"
      effortOptions={[]}
      onSelectEffort={() => {}}
      model="opus"
      modelOptions={[{ value: 'opus', label: 'Opus 5.5' }]}
      onSelectModel={() => {}}
      modelsLoading={false}
      otherProviders={[{ provider: 'codex', name: 'OpenAI Codex', options: [{ value: 'gpt-5.5', label: 'GPT-5.5' }] }]}
    />,
  );
  openModels();
  assert.equal(screen.queryByText('GPT-5.5'), null);
});

test('the excerpt keeps the latest things said, without tool calls, and clips long replies', () => {
  const row = (type: string, content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ type, content, timestamp: 0, ...extra });
  const messages = [
    row('user', 'primo'),
    ...Array.from({ length: 6 }, (_, index) => row(index % 2 ? 'assistant' : 'user', `m${index}`)),
    row('assistant', '', { isToolUse: true, toolName: 'Bash' }),
    row('assistant', 'x'.repeat(1300)),
  ];
  const excerpt = buildConversationExcerpt(messages, { user: 'Io', assistant: 'Claude' });
  const parts = excerpt.split('\n\n');
  assert.equal(parts.length, 6);
  assert.equal(excerpt.includes('primo'), false);
  assert.equal(parts[0], '**Claude:** m1');
  assert.ok(parts[5].startsWith('**Claude:** xxx') && parts[5].endsWith('…'));
  assert.ok(parts[5].length < 1300);
});
