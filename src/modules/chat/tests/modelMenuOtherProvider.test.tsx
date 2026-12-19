import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import '@/modules/i18n';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';

afterEach(cleanup);

const openModels = () => {
  fireEvent.click(screen.getByRole('button', { name: /model/i }));
  // The menu's row that opens the model list, not the trigger button.
  fireEvent.click(screen.getAllByText('Opus 5.5')[1]);
};

test('the model menu lists the other agent\'s models, which move the session to it', () => {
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
  screen.getByText('OpenAI Codex · change agent');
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
