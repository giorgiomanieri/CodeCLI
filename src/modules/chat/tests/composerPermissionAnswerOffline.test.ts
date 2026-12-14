import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import type { SetStateAction } from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { resetChatDrafts } from '@/shared/chatDrafts';
import type { PendingPermissionRequest, PermissionMode, Project, ProjectSession } from '@/shared/types';

/**
 * Answering a card while the chat socket is down: the answer is handed to the socket (which keeps
 * it until it is open again) and the card stays until the server says the request is resolved or
 * cancelled, so nothing typed in it is lost. Connected, the card goes at once, as before.
 */

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one' };
const SESSION = { id: 'session-1' } as ProjectSession;
const CARD = { requestId: 'r1', toolName: 'ExitPlanMode', input: {}, sessionId: 'session-1' } as unknown as PendingPermissionRequest;

const renderComposer = (isConnected: boolean) => {
  const sent: unknown[] = [];
  let cards: PendingPermissionRequest[] = [CARD];
  const view = renderHook(() =>
    useChatComposerState({
      selectedProject: PROJECT,
      selectedSession: SESSION,
      currentSessionId: SESSION.id,
      provider: 'claude',
      permissionMode: 'default',
      cyclePermissionMode: () => undefined,
      resolvePermissionModeForProvider: () => 'default' as PermissionMode,
      currentProviderModel: 'test-model',
      currentProviderEffort: 'medium',
      isLoading: false,
      canAbortSession: false,
      tokenBudget: null,
      isConnected,
      supportsSideQuestions: false,
      sendMessage: (message) => { sent.push(message); },
      onSessionEstablished: () => undefined,
      scrollToBottom: () => undefined,
      addMessage: () => undefined,
      setIsUserScrolledUp: () => undefined,
      setPendingPermissionRequests: (next: SetStateAction<PendingPermissionRequest[]>) => {
        cards = typeof next === 'function' ? next(cards) : next;
      },
    }));
  return { view, sent, cards: () => cards };
};

beforeEach(() => {
  resetChatDrafts();
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetChatDrafts();
});

test('offline, the answer goes to the socket to be kept and the card stays', async () => {
  const { view, sent, cards } = renderComposer(false);

  await act(async () => { view.result.current.handlePermissionDecision('r1', { allow: true }); });

  assert.equal(sent.length, 1);
  assert.deepEqual(cards().map((card) => card.requestId), ['r1']);
});

test('connected, the card goes as soon as it is answered', async () => {
  const { view, sent, cards } = renderComposer(true);

  await act(async () => { view.result.current.handlePermissionDecision('r1', { allow: true }); });

  assert.equal(sent.length, 1);
  assert.deepEqual(cards(), []);
});
