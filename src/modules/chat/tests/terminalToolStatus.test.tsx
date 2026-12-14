import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import { TERMINAL_TOOL_STATUS_STALE_MS, useTerminalToolStatus } from '@/modules/chat/hooks/useTerminalToolStatus';
import type { ProjectSession, ServerEvent } from '@/shared/types';
import type { SessionStore } from '@/modules/chat/hooks/useSessionStore';

/**
 * Split view: the terminal's PreToolUse / PostToolUse hooks send `status`
 * frames tagged `terminal-hook`. They feed the status line without marking
 * the session as a running chat turn, and an empty text puts it back.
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
  const reported: Array<[string, string]> = [];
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
    onTerminalToolStatus: (sid, text) => { reported.push([sid, text]); },
  }));
  const dispatch = (event: Record<string, unknown>) => act(() => { listener?.(event as ServerEvent); });
  return { dispatch, processing, reported };
};

test('terminal tool frames reach the tool status, never the processing map, and only for the open session', () => {
  const { dispatch, processing, reported } = renderHandlers();
  dispatch(toolStatus('Bash'));
  dispatch(toolStatus('Bash · 3 s'));
  dispatch(toolStatus('Edit', 'other-session'));
  dispatch(toolStatus(''));
  assert.deepEqual(reported, [['viewed-session', 'Bash'], ['viewed-session', 'Bash · 3 s'], ['viewed-session', '']]);
  assert.deepEqual(processing, [], 'the composer stays usable while the terminal runs a tool');

  // A chat run's own status still marks the session busy, as before.
  dispatch({ kind: 'status', sessionId: 'viewed-session', provider: 'claude', text: 'Thinking' });
  assert.deepEqual(processing, ['viewed-session']);
});

test('useTerminalToolStatus shows the text, keeps its clock across ticks and clears on an empty text', () => {
  const { result } = renderHook(() => useTerminalToolStatus({ sessionId: 's1' }));
  assert.equal(result.current.activity, null);

  act(() => result.current.report('s1', 'Bash'));
  const startedAt = result.current.activity?.startedAt;
  assert.equal(result.current.activity?.statusText, 'Bash');
  assert.equal(result.current.activity?.canInterrupt, false, 'no Stop: the chat does not own the terminal run');

  act(() => result.current.report('s1', 'Bash · 1 s'));
  assert.equal(result.current.activity?.statusText, 'Bash · 1 s');
  assert.equal(result.current.activity?.startedAt, startedAt);

  act(() => result.current.report('other', 'Edit'));
  assert.equal(result.current.activity?.statusText, 'Bash · 1 s', 'another session is ignored');

  act(() => result.current.report('s1', ''));
  assert.equal(result.current.activity, null);
});

test('useTerminalToolStatus clears when the session changes or the frames stop', () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(({ sessionId }) => useTerminalToolStatus({ sessionId }), {
    initialProps: { sessionId: 's1' as string | null },
  });
  act(() => result.current.report('s1', 'Bash'));
  rerender({ sessionId: 's2' });
  assert.equal(result.current.activity, null);

  act(() => result.current.report('s2', 'Read'));
  act(() => { vi.advanceTimersByTime(TERMINAL_TOOL_STATUS_STALE_MS - 100); });
  assert.equal(result.current.activity?.statusText, 'Read');
  act(() => { vi.advanceTimersByTime(200); });
  assert.equal(result.current.activity, null, 'a lost clear does not leave the line up');
});
