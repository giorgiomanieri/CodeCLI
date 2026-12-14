import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { beforeEach, it, vi } from 'vitest';

import type { NormalizedMessage } from '@/shared/types';

/**
 * A long session loads its newest page first, so the header total cannot be
 * summed from the loaded messages: the server sends the whole-session total
 * with every page and the store keeps it.
 */

const sessionMessages = vi.fn();

vi.mock('@/shared/api', () => ({
  api: {
    providers: {
      sessionMessages: (...args: unknown[]) => sessionMessages(...args),
    },
  },
}));

const WHOLE_SESSION = {
  input_tokens: 60,
  output_tokens: 150,
  cache_read_input_tokens: 300,
  cache_creation_input_tokens: 7,
};

const lastPageOnly: NormalizedMessage[] = [{
  id: '9',
  kind: 'text',
  role: 'assistant',
  provider: 'claude',
  sessionId: 'session-1',
  content: 'newest answer',
  timestamp: '2026-01-01T00:00:09.000Z',
  responseUsage: { input_tokens: 30, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  responseUsageId: 'msg_3',
} as NormalizedMessage];

beforeEach(() => {
  sessionMessages.mockReset();
  sessionMessages.mockResolvedValue({
    ok: true,
    json: async () => ({ data: { messages: lastPageOnly, total: 40, hasMore: true, sessionTokens: WHOLE_SESSION } }),
  });
});

it('keeps the whole-session total the server sent with a partial page', async () => {
  const { useSessionStore } = await import('@/modules/chat/hooks/useSessionStore');
  const { result } = renderHook(() => useSessionStore());
  await act(async () => {
    await result.current.fetchFromServer('session-1', { limit: 1, offset: 0 });
  });

  const slot = result.current.getSessionSlot('session-1');
  assert.equal(slot?.hasMore, true);
  assert.deepEqual(slot?.sessionTokens, WHOLE_SESSION);
});
