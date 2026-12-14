import assert from 'node:assert/strict';

import { renderHook } from '@testing-library/react';
import { test } from 'vitest';

import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import { createMessageHistoryRefreshCoordinator } from '@/modules/chat/utils/messageHistoryRefreshCoordinator';
import type { SessionStore } from '@/modules/chat/hooks/useSessionStore';
import type { ProjectSession, ServerEvent } from '@/shared/types';

/**
 * In split view the conversation is driven from the terminal, so the chat
 * gets no live chat frames for it: the only signal is the server's
 * `session_upserted`, sent when the transcript file on disk changes. While
 * mirroring, that signal must refresh the viewed session's messages — and
 * only that session's.
 */

const VIEWED = 'viewed-session';

const renderHandlers = (options: {
  mirrorActive: boolean;
  requestLatestMessages?: (sessionId: string, allowNetwork?: boolean) => Promise<void>;
}) => {
  let listener: ((event: ServerEvent) => void) | null = null;
  const requested: string[] = [];

  renderHook(() => useChatRealtimeHandlers({
    isActive: true,
    mirrorActive: options.mirrorActive,
    subscribe: (fn) => {
      listener = fn;
      return () => { listener = null; };
    },
    provider: 'claude',
    selectedSession: { id: VIEWED } as ProjectSession,
    currentSessionId: VIEWED,
    setTokenBudget: () => {},
    pendingPermissionRequests: [],
    setPendingPermissionRequests: () => {},
    streamTimerRef: { current: null },
    accumulatedStreamRef: { current: '' },
    lastSeqRef: { current: new Map() },
    statusCheckSentAtRef: { current: new Map() },
    requestLatestMessages: options.requestLatestMessages ?? (async (sessionId) => { requested.push(sessionId); }),
    sessionStore: { appendRealtime: () => {} } as unknown as SessionStore,
  }));

  const dispatch = (event: Record<string, unknown>) => listener?.(event as unknown as ServerEvent);
  return { dispatch, requested };
};

const upserted = (sessionId: string, providerSessionId: string | null = null) => ({
  kind: 'session_upserted',
  sessionId,
  providerSessionId,
  provider: 'claude',
  session: { id: sessionId },
  project: null,
});

test('session_upserted for the viewed session requests the latest messages when mirroring', () => {
  const { dispatch, requested } = renderHandlers({ mirrorActive: true });

  dispatch(upserted(VIEWED));

  assert.deepEqual(requested, [VIEWED]);
});

test('session_upserted matching providerSessionId of the viewed session also refreshes', () => {
  const { dispatch, requested } = renderHandlers({ mirrorActive: true });

  // The viewed id can be the provider-native one, as it is for sessions
  // indexed from disk before their app row mapping existed.
  dispatch(upserted('app-row-id', VIEWED));

  assert.deepEqual(requested, [VIEWED]);
});

test('session_upserted for another session does nothing', () => {
  const { dispatch, requested } = renderHandlers({ mirrorActive: true });

  dispatch(upserted('other-session', 'other-provider-id'));

  assert.deepEqual(requested, []);
});

test('session_upserted does nothing when mirrorActive is false', () => {
  const { dispatch, requested } = renderHandlers({ mirrorActive: false });

  dispatch(upserted(VIEWED));

  assert.deepEqual(requested, []);
});

test('a burst of ten events results in at most two network refreshes', async () => {
  let fetches = 0;
  const coordinator = createMessageHistoryRefreshCoordinator(
    async () => {
      fetches += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return true;
    },
    () => true,
  );
  const { dispatch } = renderHandlers({
    mirrorActive: true,
    requestLatestMessages: (sessionId, allowNetwork) => coordinator.request(sessionId, allowNetwork),
  });

  for (let index = 0; index < 10; index += 1) {
    dispatch(upserted(VIEWED));
  }
  await new Promise((resolve) => setTimeout(resolve, 50));

  assert.ok(fetches >= 1, 'the change is fetched');
  assert.ok(fetches <= 2, `expected at most two fetches, got ${fetches}`);
});
