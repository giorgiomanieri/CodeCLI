import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type * as SharedApi from '@/shared/api';
import type { ChatMessage, Project, ProjectSession, ServerEvent } from '@/shared/types';

/**
 * A subagent opens as a read-only chat: its transcript comes from
 * `api.subagentMessages`, the composer is gone, a header names the subagent
 * and leads back to the parent session, and the transcript is read again when
 * the server says that subagent's file changed. Only the heavy leaves (the
 * transcript pane and the composer) are stubbed; the session store, the
 * session state hook and the websocket listener wiring are the real ones.
 */

const harness = vi.hoisted(() => ({
  listeners: new Set<(event: ServerEvent) => void>(),
  subagentMessages: vi.fn(),
  sessionSubagents: vi.fn(),
  sessionMessages: vi.fn(),
}));

const page = (texts: string[]) => ({
  ok: true,
  status: 200,
  json: async () => ({
    success: true,
    data: {
      messages: texts.map((content, index) => ({
        id: `m${index}`,
        sessionId: 'parent',
        timestamp: new Date(2026, 11, 14, 10, index).toISOString(),
        provider: 'claude',
        kind: 'text',
        role: 'assistant',
        content,
      })),
      total: texts.length,
      hasMore: false,
    },
  }),
});

vi.mock('@/shared/api', async (importOriginal) => {
  const actual = await importOriginal<typeof SharedApi>();
  return {
    ...actual,
    api: {
      ...actual.api,
      subagentMessages: harness.subagentMessages,
      sessionSubagents: harness.sessionSubagents,
      providers: { ...actual.api.providers, sessionMessages: harness.sessionMessages },
    },
  };
});
vi.mock('@/shared/context/WebSocketContext', () => {
  // One stable function, like the real context's, so effects keyed on it do not rerun every render.
  const subscribe = (listener: (event: ServerEvent) => void) => {
    harness.listeners.add(listener);
    return () => { harness.listeners.delete(listener); };
  };
  return { useWebSocket: () => ({ isConnected: true, subscribe }) };
});
vi.mock('@/modules/chat/composer/useScheduledMessages', () => ({
  useScheduledMessages: () => ({ scheduledMessages: [], schedule: async () => false, cancel: async () => false }),
}));
vi.mock('@/shared/context/SessionProtectionContext', () => ({
  useProcessingSessions: () => new Map(),
  useSessionProtectionActions: () => ({
    markSessionProcessing: () => {},
    markSessionIdle: () => {},
    markSessionBackground: () => {},
    getSessionActivity: () => null,
  }),
}));
vi.mock('@/modules/task-master', () => ({
  useTasksSettings: () => ({ tasksEnabled: false, isTaskMasterInstalled: false }),
}));
vi.mock('@/modules/command-palette', () => ({ usePaletteOpsRegister: () => {} }));
vi.mock('@/modules/chat/hooks/useChatProviderState', () => ({
  useChatProviderState: () => ({ provider: 'claude', pendingPermissionRequests: [] }),
}));
vi.mock('@/modules/chat/hooks/useChatComposerState', () => ({
  useChatComposerState: () => ({ input: '', setInput: () => {}, textareaRef: { current: null } }),
}));
vi.mock('@/modules/chat/transcript/ChatMessagesPane', () => ({
  default: ({ chatMessages }: { chatMessages: ChatMessage[] }) => (
    <ol data-testid="transcript">
      {chatMessages.map((message, index) => <li key={index}>{String(message.content)}</li>)}
    </ol>
  ),
}));
vi.mock('@/modules/chat/composer/ChatComposer', () => ({ default: () => <div data-testid="composer" /> }));
vi.mock('@/modules/chat/modals/CommandResultModal', () => ({ default: () => null }));

const { default: ChatInterface } = await import('@/modules/chat/ChatInterface');

await i18n.changeLanguage('it');

const project: Project = { projectId: 'p1', displayName: 'repo', fullPath: '/work/repo', path: '/work/repo' };
const parent: ProjectSession = { id: 'parent', provider: 'claude' };

const emit = (event: ServerEvent) => {
  for (const listener of [...harness.listeners]) listener(event);
};

function renderView(onNavigateToSession = vi.fn()) {
  render(
    <ChatInterface
      isActive
      selectedProject={project}
      selectedSession={parent}
      routeSessionId="parent"
      readOnly={{ agentId: 'a1' }}
      ws={null}
      sendMessage={() => {}}
      onNavigateToSession={onNavigateToSession}
    />,
  );
  return onNavigateToSession;
}

afterEach(() => {
  harness.listeners.clear();
  harness.subagentMessages.mockReset();
  harness.sessionSubagents.mockReset();
  harness.sessionMessages.mockReset();
});

function stubReads(transcripts: string[][]) {
  let call = 0;
  harness.subagentMessages.mockImplementation(async () => page(transcripts[Math.min(call++, transcripts.length - 1)]));
  harness.sessionSubagents.mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      data: { subagents: [{ agentId: 'a1', description: 'Cerca i test', subagentType: 'Explore', lastActivityAt: '2026-12-14T10:00:00Z' }] },
    }),
  });
}

test('rendersTranscriptWithoutComposer', async () => {
  stubReads([['prima riga', 'seconda riga']]);
  renderView();

  await waitFor(() => assert.equal(screen.getByTestId('transcript').children.length, 2));
  assert.deepEqual(harness.subagentMessages.mock.calls[0], ['parent', 'a1']);
  assert.equal(harness.sessionMessages.mock.calls.length, 0, 'the parent transcript endpoint must not be used');
  assert.equal(screen.queryByTestId('composer'), null);
  await waitFor(() => assert.ok(screen.getByText(/Subagente · Cerca i test/)));
});

test('backLinkGoesToParentSession', async () => {
  stubReads([['x']]);
  const onNavigateToSession = renderView();

  fireEvent.click(await screen.findByRole('button', { name: 'Torna alla sessione' }));
  assert.deepEqual(onNavigateToSession.mock.calls, [['parent']]);
});

test('reloadsOnUpdate', async () => {
  stubReads([['prima'], ['prima', 'dopo']]);
  renderView();
  await waitFor(() => assert.equal(screen.getByTestId('transcript').children.length, 1));

  act(() => emit({ kind: 'subagents_updated', sessionId: 'parent', agentId: 'altro', lastActivityAt: '2026-12-14T10:01:00Z' } as ServerEvent));
  act(() => emit({ kind: 'subagents_updated', sessionId: 'altra-sessione', agentId: 'a1', lastActivityAt: '2026-12-14T10:01:00Z' } as ServerEvent));
  await act(async () => {});
  assert.equal(harness.subagentMessages.mock.calls.length, 1, 'other subagents and other sessions do not reload this view');

  act(() => emit({ kind: 'subagents_updated', sessionId: 'parent', agentId: 'a1', lastActivityAt: '2026-12-14T10:02:00Z' } as ServerEvent));
  await waitFor(() => assert.equal(screen.getByTestId('transcript').children.length, 2));
  assert.equal(harness.subagentMessages.mock.calls.length, 2);
});

test('showsTheSubagentModelInTheHeader', async () => {
  stubReads([['x']]);
  harness.sessionSubagents.mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      data: { subagents: [{ agentId: 'a1', description: 'Cerca i test', subagentType: 'Explore', model: 'claude-sonnet-5-5', lastActivityAt: '2026-12-14T10:00:00Z' }] },
    }),
  });
  renderView();

  await waitFor(() => assert.ok(screen.getByText(/Subagente · Cerca i test/)));
  const chip = await waitFor(() => {
    const found = document.querySelector('[data-subagent-model]');
    assert.ok(found);
    return found;
  });
  assert.equal(chip.textContent, 'Sonnet 5.5');
  assert.equal(chip.getAttribute('title'), 'claude-sonnet-5-5');
});
