import assert from 'node:assert/strict';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import type { PendingPermissionRequest } from '@/shared/types';

/** A long typed answer stays readable, and Ctrl+click hands an answer to the composer. */

const request = {
  requestId: 'q1',
  toolName: 'AskUserQuestion',
  sessionId: 's1',
  input: {
    questions: [
      { question: 'Quale editor?', header: 'Editor', multiSelect: false, options: [{ label: 'VS Code', description: 'Il solito' }, { label: 'Vim' }] },
    ],
  },
} as unknown as PendingPermissionRequest;

afterEach(cleanup);

test('the typed answer is a field that wraps: Shift+Enter adds a line, Enter sends', () => {
  const onDecision = vi.fn();
  render(<AskUserQuestionPanel request={request} onDecision={onDecision} />);
  fireEvent.click(screen.getByText('Other...'));

  const field = screen.getByPlaceholderText(/./) as HTMLTextAreaElement;
  assert.equal(field.tagName, 'TEXTAREA');
  assert.ok(field.className.includes('whitespace-pre-wrap'));

  fireEvent.change(field, { target: { value: 'una risposta lunga' } });
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
  assert.equal(onDecision.mock.calls.length, 0);

  fireEvent.keyDown(field, { key: 'Enter' });
  assert.equal(onDecision.mock.calls.length, 1);
  const answers = (onDecision.mock.calls[0][1] as { updatedInput: { answers: Record<string, string> } }).updatedInput.answers;
  assert.equal(answers['Quale editor?'], 'una risposta lunga');
});

test('Ctrl+click on an answer copies it into the text bar and does not pick it', () => {
  const onInsertText = vi.fn();
  render(<AskUserQuestionPanel request={request} onDecision={() => {}} onInsertText={onInsertText} />);
  const option = screen.getByText('VS Code').closest('button') as HTMLButtonElement;

  fireEvent.click(option, { ctrlKey: true });
  assert.deepEqual(onInsertText.mock.calls, [['VS Code']]);
  assert.equal(option.className.includes('ring-1'), false);

  fireEvent.click(option, { metaKey: true });
  assert.equal(onInsertText.mock.calls.length, 2);

  fireEvent.click(option);
  assert.equal(onInsertText.mock.calls.length, 2);
  assert.equal(option.className.includes('ring-1'), true);
});
