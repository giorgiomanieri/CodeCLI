// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import ActivityIndicator from '@/modules/chat/composer/ActivityIndicator';
import { SubagentNavigationProvider } from '@/shared/context/SubagentNavigationContext';
import { useRunningSubagents } from '@/shared/hooks/useRunningSubagents';
import { isSubagentAtWork } from '@/shared/hooks/useSessionSubagents';
import type { SubagentSummary } from '@/shared/types';

const mocks = vi.hoisted(() => ({
  sessionSubagents: vi.fn(),
  listeners: new Set<(event: Record<string, unknown>) => void>(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { count?: number }) => (options?.count === undefined ? key : `${key}:${options.count}`) }),
}));
vi.mock('@/shared/context/WebSocketContext', () => {
  const subscribe = (listener: (event: Record<string, unknown>) => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  };
  return { useWebSocket: () => ({ subscribe }) };
});
vi.mock('@/shared/api', () => ({
  api: { sessionSubagents: mocks.sessionSubagents },
  readApiJson: async (response: unknown) => response,
}));

const agent = (agentId: string, over: Partial<SubagentSummary> = {}): SubagentSummary => ({
  agentId, description: `Agent ${agentId}`, subagentType: null, model: 'claude-sonnet-5-5',
  startedAt: new Date(Date.now() - 65_000).toISOString(), lastActivityAt: new Date().toISOString(), messageCount: 2, isRunning: true, ...over,
});
const emit = (event: Record<string, unknown>) => act(() => { mocks.listeners.forEach((listener) => listener(event)); });

beforeEach(() => {
  mocks.listeners.clear();
  mocks.sessionSubagents.mockReset();
});
afterEach(cleanup);

test('a silent agent counts for longer while its session is busy, a finished one never', () => {
  const now = Date.now();
  const quiet = agent('a', { lastActivityAt: new Date(now - 10 * 60_000).toISOString() });
  expect(isSubagentAtWork(quiet, true, now)).toBe(true);
  expect(isSubagentAtWork(quiet, false, now)).toBe(false);
  expect(isSubagentAtWork(agent('b', { isRunning: false }), true, now)).toBe(false);
  expect(isSubagentAtWork(agent('c', { isRunning: undefined }), false, now)).toBe(false);
});

test('an idle session is read only once one of its agents writes, and an agent leaves when it ends', async () => {
  mocks.sessionSubagents.mockResolvedValue({ data: { subagents: [agent('a'), agent('old', { isRunning: false })] } });
  const { result } = renderHook(() => useRunningSubagents('s1', false));
  expect(mocks.sessionSubagents).not.toHaveBeenCalled();

  const update = { kind: 'subagents_updated', sessionId: 's1', agentId: 'a', lastActivityAt: new Date().toISOString() };
  emit({ ...update, sessionId: 'other' });
  expect(mocks.sessionSubagents).not.toHaveBeenCalled();
  emit({ ...update, isRunning: true });
  await waitFor(() => expect(result.current.map((item) => item.agentId)).toEqual(['a']));

  emit({ ...update, isRunning: false });
  expect(result.current).toEqual([]);
});

test('the button counts the agents also when the session is idle, and opens the chosen one', () => {
  const open = vi.fn();
  const { rerender, container } = render(
    <SubagentNavigationProvider value={open}>
      <ActivityIndicator activity={null} sessionId="s1" runningSubagents={[agent('a'), agent('b')]} />
    </SubagentNavigationProvider>,
  );
  const button = screen.getByRole('button', { name: 'runningSubagents.count:2' });
  expect(button.textContent).toBe('2');
  fireEvent.click(button);
  expect(screen.getAllByRole('menuitem').length).toBe(2);
  expect(screen.getAllByText('1m 5s').length).toBe(2);
  fireEvent.click(screen.getByText('Agent b'));
  expect(open).toHaveBeenCalledWith('s1', 'b');
  expect(screen.queryByRole('menu')).toBeNull();

  rerender(<ActivityIndicator activity={null} sessionId="s1" runningSubagents={[]} />);
  expect(container.textContent).toBe('');
});
