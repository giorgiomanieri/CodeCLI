import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import TaskProgressBar from '@/modules/chat/composer/TaskProgressBar';
import { findTaskProgress } from '@/modules/chat/utils/taskProgress';
import type { ChatMessage, TodoItem } from '@/shared/types';

const list = (...statuses: string[]) => statuses.map((status, index) => ({ content: `Passo ${index + 1}`, status })) as unknown as TodoItem[];
const call = (todos: TodoItem[]) => ({ type: 'assistant', timestamp: '', isToolUse: true, toolName: 'TodoWrite', toolInput: JSON.stringify({ todos }) }) as unknown as ChatMessage;
const sent = { type: 'user', content: 'ok', timestamp: '' } as ChatMessage;
const bar = () => screen.queryByRole('progressbar');

beforeEach(async () => { await i18n.changeLanguage('it'); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

test('the latest list counts, and knows whether a message followed it', () => {
  expect(findTaskProgress([sent])).toBeNull();
  expect(findTaskProgress([call(list('pending')), call(list('completed', 'pending'))])).toEqual({ todos: list('completed', 'pending'), isFollowed: false });
  expect(findTaskProgress([call(list('pending')), sent])?.isFollowed).toBe(true);
  expect(findTaskProgress([call([])])).toBeNull();
});

test('it says how far the agent is and what it does, and opens the list', () => {
  render(<TaskProgressBar progress={{ todos: list('completed', 'in_progress', 'pending'), isFollowed: false }} isProcessing />);
  expect(screen.getByText('1 di 3')).toBeTruthy();
  expect(bar()?.getAttribute('aria-valuenow')).toBe('1');
  expect(bar()?.children.length).toBe(3);
  expect(screen.queryByText('Passo 3')).toBeNull();
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('Passo 3')).toBeTruthy();
});

test('it stays full for a moment, then goes', () => {
  vi.useFakeTimers();
  const { rerender } = render(<TaskProgressBar progress={{ todos: list('in_progress'), isFollowed: false }} isProcessing />);
  rerender(<TaskProgressBar progress={{ todos: list('completed'), isFollowed: false }} isProcessing />);
  expect(screen.getByText('Tutte le attività completate')).toBeTruthy();
  act(() => { vi.advanceTimersByTime(5000); });
  expect(bar()).toBeNull();
});

test('nothing is shown for a list already complete, or left behind by a later message', () => {
  const { rerender } = render(<TaskProgressBar progress={null} isProcessing />);
  expect(bar()).toBeNull();
  rerender(<TaskProgressBar progress={{ todos: list('completed'), isFollowed: false }} isProcessing={false} />);
  expect(bar()).toBeNull();
  rerender(<TaskProgressBar progress={{ todos: list('pending'), isFollowed: true }} isProcessing={false} />);
  expect(bar()).toBeNull();
  rerender(<TaskProgressBar progress={{ todos: list('pending'), isFollowed: true }} isProcessing />);
  expect(bar()).toBeTruthy();
});
