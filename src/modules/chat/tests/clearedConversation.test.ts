import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import { useChatSessionState } from '@/modules/chat/hooks/useChatSessionState';
import type { NormalizedMessage, Project, ProjectSession } from '@/shared/types';

/** /clear empties the chat together with the context; what came before is one press away. */

afterEach(() => { localStorage.clear(); });

const row = (id: string, minute: number, extra = {}): NormalizedMessage => ({
  id, kind: 'text', role: 'assistant', provider: 'claude', sessionId: 's1', content: id, timestamp: `2026-01-01T10:0${minute}:00.000Z`, ...extra,
} as NormalizedMessage);

test('the chat starts at the last clear, until the earlier conversation is asked for', () => {
  let messages = [row('prima', 0), row('clear-1', 1, { contextCleared: true }), row('dopo', 2)];
  const slot = { fetchedAt: 1, status: 'idle', total: 9, hasMore: true, offset: 3 };
  const store = {
    fetchFromServer: () => new Promise(() => undefined), fetchMore: vi.fn(), appendRealtime: vi.fn(), setActiveSession: vi.fn(),
    refreshLatestFromServer: async () => ({ slot, applied: true, changed: false, deferred: false }),
    isStale: () => false, updateStreaming: vi.fn(), finalizeStreaming: vi.fn(), getMessages: () => messages, getSessionSlot: () => slot,
  };
  const params = {
    isActive: true,
    selectedProject: { projectId: 'p', displayName: 'P', fullPath: '/p' } as Project,
    selectedSession: { id: 's1' } as ProjectSession,
    ws: null, sendMessage: vi.fn(), resetStreamingState: vi.fn(),
    statusCheckSentAtRef: { current: new Map() }, lastSeqRef: { current: new Map() }, sessionStore: store as never,
  };
  const view = renderHook(() => useChatSessionState(params));
  const shown = () => view.result.current.chatMessages.map((message) => message.content);

  assert.deepEqual(shown(), ['clear-1', 'dopo']);
  assert.equal(view.result.current.hasMoreMessages, false);
  act(() => view.result.current.showEarlierConversation?.());
  assert.deepEqual(shown(), ['prima', 'clear-1', 'dopo']);
  assert.equal(view.result.current.showEarlierConversation, undefined);

  // The next clear empties the chat again.
  messages = [...messages, row('clear-2', 3, { contextCleared: true })];
  view.rerender();
  assert.deepEqual(shown(), ['clear-2']);
});
