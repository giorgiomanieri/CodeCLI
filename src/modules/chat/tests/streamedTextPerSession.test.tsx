import assert from 'node:assert/strict';

import { renderHook } from '@testing-library/react';
import { test } from 'vitest';

import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import type { ProjectSession, ServerEvent } from '@/shared/types';

/** A reply streamed while another session is on screen used to become one message per fragment. */

test('each session keeps its streamed reply whole, on screen or not, also across a switch', () => {
  let listener: ((event: ServerEvent) => void) | null = null;
  const view = renderHook(({ viewed }: { viewed: string }) => {
    const store = useSessionStore();
    useChatRealtimeHandlers({
      isActive: true,
      subscribe: (fn) => { listener = fn; return () => { listener = null; }; },
      provider: 'claude',
      selectedSession: { id: viewed } as ProjectSession,
      currentSessionId: viewed,
      setTokenBudget: () => {}, pendingPermissionRequests: [], setPendingPermissionRequests: () => {},
      streamTimerRef: { current: null }, lastSeqRef: { current: new Map() }, statusCheckSentAtRef: { current: new Map() },
      requestLatestMessages: async () => {},
      sessionStore: store,
    });
    return store;
  }, { initialProps: { viewed: 'a' } });
  const send = (sessionId: string, kind: string, content?: string) => listener?.({ kind, sessionId, content } as unknown as ServerEvent);
  const texts = (id: string) => view.result.current.getMessages(id).map((message) => message.content);

  send('b', 'stream_delta', 'preparo io l\'');
  send('a', 'stream_delta', 'altro ');
  send('b', 'stream_delta', 'installer ');
  view.rerender({ viewed: 'b' });
  send('b', 'stream_delta', 'della 1.39.1');
  send('a', 'stream_delta', 'testo');
  send('b', 'stream_end');
  send('a', 'stream_end');

  assert.deepEqual(texts('b'), ['preparo io l\'installer della 1.39.1']);
  assert.deepEqual(texts('a'), ['altro testo']);
});
