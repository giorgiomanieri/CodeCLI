import assert from 'node:assert/strict';

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { test, vi } from 'vitest';

import '@/modules/i18n';
import ParentQuestionNotice from '@/modules/chat/composer/ParentQuestionNotice';
import { useParentSessionQuestions } from '@/modules/chat/hooks/useParentSessionQuestions';
import type { ServerEvent } from '@/shared/types';

/**
 * In a subagent view the main session's questions are not shown as cards
 * (they are answered in the main session); the view counts them and shows a
 * banner with a button that goes back there.
 */

function fakeSubscribe() {
  const listeners = new Set<(event: ServerEvent) => void>();
  const subscribe = (listener: (event: ServerEvent) => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const emit = (event: ServerEvent) => act(() => { listeners.forEach((listener) => listener(event)); });
  return { subscribe, emit };
}

const hookRequest = (requestId: string, sessionId = 'parent-1') => ({
  kind: 'permission_request',
  sessionId,
  requestId,
  toolName: 'AskUserQuestion',
  input: {},
  context: { source: 'terminal-hook' },
});

test('counts the parent session\'s open terminal questions and drops the answered ones', () => {
  const { subscribe, emit } = fakeSubscribe();
  const { result } = renderHook(() => useParentSessionQuestions(subscribe, 'parent-1'));
  assert.equal(result.current, 0);

  emit(hookRequest('r1'));
  emit(hookRequest('r1'));
  emit(hookRequest('r2'));
  emit(hookRequest('other', 'another-session'));
  emit({ kind: 'permission_request', sessionId: 'parent-1', requestId: 'chat-run', toolName: 'Bash' });
  assert.equal(result.current, 2, 'one per terminal question of the parent, a replay counted once');

  emit({ kind: 'permission_resolved', sessionId: 'parent-1', requestId: 'r1' });
  emit({ kind: 'permission_cancelled', sessionId: 'parent-1', requestId: 'r2', reason: 'timeout' });
  assert.equal(result.current, 0);
});

test('after a reconnect, a question answered meanwhile is not counted any more', () => {
  const { subscribe, emit } = fakeSubscribe();
  const { result } = renderHook(() => useParentSessionQuestions(subscribe, 'parent-1'));
  emit(hookRequest('r1'));
  emit(hookRequest('r2'));
  emit({ kind: 'open_permissions', sessionId: 'parent-1', requestIds: ['r2'] });
  assert.equal(result.current, 1);
});

test('outside a subagent view nothing is counted', () => {
  const { subscribe, emit } = fakeSubscribe();
  const { result } = renderHook(() => useParentSessionQuestions(subscribe, null));
  emit(hookRequest('r1'));
  assert.equal(result.current, 0);
});

test('the banner says a question waits in the main session and its button goes there', () => {
  const onOpenParent = vi.fn();
  render(<ParentQuestionNotice onOpenParent={onOpenParent} />);
  assert.ok(screen.getByText(/question is waiting in the main session|Domanda in attesa nella sessione principale/));
  fireEvent.click(screen.getByRole('button'));
  assert.equal(onOpenParent.mock.calls.length, 1);
});
