import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { resetChatDrafts } from '@/shared/chatDrafts';
import type { PermissionMode, Project } from '@/shared/types';

/** The composer's errors are in the app's language, with the server's reason after them. */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };

const renderNewChat = () => {
  const messages: Array<{ type: string; content: unknown }> = [];
  const view = renderHook(() =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: null,
      currentSessionId: null,
      provider: 'claude',
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'test-model',
      currentProviderEffort: 'medium',
      isLoading: false,
      canAbortSession: false,
      tokenBudget: null,
      isConnected: true,
      supportsSideQuestions: false,
      sendMessage: () => undefined,
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: (message) => { messages.push(message as { type: string; content: unknown }); },
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: () => undefined,
    }));
  return { view, messages };
};

beforeEach(async () => {
  await i18n.changeLanguage('it');
  resetChatDrafts();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (
    String(url).includes('/sessions') && init?.method === 'POST'
      ? new Response('{}', { status: 500, headers: { 'Content-Type': 'application/json' } })
      : new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
  )));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  resetChatDrafts();
  await i18n.changeLanguage('en');
});

test('a new session that cannot start says so in Italian', async () => {
  const { view, messages } = renderNewChat();
  await act(async () => { view.result.current.setInput('ciao'); });
  await act(async () => { await view.result.current.handleSubmit({ preventDefault: () => undefined } as never); });

  const errors = messages.filter((message) => message.type === 'error').map((message) => String(message.content));
  assert.equal(errors.length, 1, JSON.stringify(errors));
  assert.match(errors[0], /^Impossibile avviare una nuova sessione: /);
});
