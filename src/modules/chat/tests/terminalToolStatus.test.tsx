import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import type { ProjectSession, ServerEvent } from '@/shared/types';
import type { SessionStore } from '@/modules/chat/hooks/useSessionStore';

/**
 * The terminal's PreToolUse / PostToolUse hooks send `status` frames tagged
 * `terminal-hook`. They never mark the session as a running chat turn: what
 * the agent does is shown by the activity icon (`session_activity`).
 */

afterEach(() => {
  vi.useRealTimers();
});

const toolStatus = (text: string, sessionId = 'viewed-session') => ({
  kind: 'status',
  sessionId,
  provider: 'claude',
  text,
  canInterrupt: false,
  context: { source: 'terminal-hook' },
});

const renderHandlers = () => {
  let listener: ((event: ServerEvent) => void) | null = null;
  const processing: string[] = [];
  renderHook(() => useChatRealtimeHandlers({
    isActive: true,
    subscribe: (fn) => {
      listener = fn;
      return () => { listener = null; };
    },
    provider: 'claude',
    selectedSession: { id: 'viewed-session' } as ProjectSession,
    currentSessionId: 'viewed-session',
    setTokenBudget: () => {},
    pendingPermissionRequests: [],
    setPendingPermissionRequests: () => {},
    streamTimerRef: { current: null },
    accumulatedStreamRef: { current: '' },
    lastSeqRef: { current: new Map() },
    statusCheckSentAtRef: { current: new Map() },
    onSessionProcessing: (sid) => { processing.push(String(sid)); },
    onSessionIdle: () => {},
    requestLatestMessages: async () => {},
    sessionStore: { appendRealtime: () => {} } as unknown as SessionStore,
  }));
  const dispatch = (event: Record<string, unknown>) => act(() => { listener?.(event as ServerEvent); });
  return { dispatch, processing };
};

test('terminal tool frames never reach the processing map', () => {
  const { dispatch, processing } = renderHandlers();
  dispatch(toolStatus('Bash'));
  dispatch(toolStatus('Bash · 3 s'));
  dispatch(toolStatus('Edit', 'other-session'));
  dispatch(toolStatus(''));
  assert.deepEqual(processing, [], 'the composer stays usable while the terminal runs a tool');

  // A chat run's own status still marks the session busy, as before.
  dispatch({ kind: 'status', sessionId: 'viewed-session', provider: 'claude', text: 'Thinking' });
  assert.deepEqual(processing, ['viewed-session']);
});
