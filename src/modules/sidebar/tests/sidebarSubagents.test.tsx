import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { TFunction } from 'i18next';
import { beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import itSidebar from '@/modules/i18n/locales/it/sidebar.json';
import { SessionPinsProvider } from '@/modules/sidebar/SessionPinsProvider';
import SidebarProjectSessions from '@/modules/sidebar/SidebarProjectSessions';
import type * as SharedApi from '@/shared/api';
import { SubagentNavigationProvider } from '@/shared/context/SubagentNavigationContext';
import type { ServerEvent, SessionActivityState, SessionWithProvider, SubagentSummary } from '@/shared/types';

/**
 * The third level of the sidebar: the subagents at work under a session, read
 * while it is busy or once one of them writes, and kept fresh by
 * `subagents_updated` frames. A finished one is not shown.
 */

const mocks = vi.hoisted(() => ({
  compact: false,
  activity: new Map<string, unknown>(),
  listeners: new Set<(event: unknown) => void>(),
  sessionSubagents: vi.fn(),
  pinnedSessions: vi.fn(),
  setSessionPinned: vi.fn(),
}));

vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => mocks.compact }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set(['claude']) }));
vi.mock('@/modules/sidebar/SessionOptions', () => ({ default: () => null }));
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => mocks.activity }));
vi.mock('@/shared/context/WebSocketContext', () => {
  const subscribe = (listener: (event: unknown) => void) => {
    mocks.listeners.add(listener);
    return () => { mocks.listeners.delete(listener); };
  };
  return { useWebSocket: () => ({ subscribe }) };
});
vi.mock('@/shared/api', async (importActual) => {
  const actual = await importActual<typeof SharedApi>();
  return {
    ...actual,
    api: {
      ...actual.api,
      sessionSubagents: mocks.sessionSubagents,
      pinnedSessions: mocks.pinnedSessions,
      setSessionPinned: mocks.setSessionPinned,
    },
  };
});

const t = ((key: string, options?: Record<string, unknown>) => {
  const value = key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    itSidebar,
  );
  if (typeof value !== 'string') return key;
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ''));
}) as TFunction;

const noop = () => {};
const NOW = Date.now();
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
const regia: SessionWithProvider = { id: 'regia', summary: 'Regia', __provider: 'claude', lastActivity: '2026-12-10T10:00:00Z' };
const altra: SessionWithProvider = { id: 'altra', summary: 'Altra', __provider: 'claude', lastActivity: '2026-12-09T10:00:00Z' };

const subagent = (agentId: string, over: Partial<SubagentSummary> = {}): SubagentSummary => ({
  agentId, description: `Agente ${agentId}`, subagentType: 'general-purpose', model: 'claude-opus-5-5', startedAt: ago(60), lastActivityAt: ago(1), messageCount: 3, isRunning: true, ...over,
});
const reply = (subagents: SubagentSummary[]) => ({ ok: true, json: async () => ({ success: true, data: { subagents } }) });

const props = (overrides: Partial<ComponentProps<typeof SidebarProjectSessions>> = {}): ComponentProps<typeof SidebarProjectSessions> => ({
  project: { projectId: 'project', displayName: 'Project', fullPath: '/workspace/project' },
  isExpanded: true, sessions: [regia, altra], selectedSession: null, initialSessionsLoaded: true,
  hasMoreSessions: false, isLoadingMoreSessions: false,
  activeSessions: new Set(), backgroundSessionIds: new Set(), attentionSessionIds: new Set(),
  currentTime: new Date('2026-12-14T00:00:00Z'), sessionRenameId: null, sessionRenameDraft: '',
  onRenameDraftChange: noop, onStartEditingSession: noop, onCancelEditingSession: noop,
  onSaveEditingSession: noop, onProjectSelect: noop, onSessionSelect: noop, onArchiveSession: noop, onDeleteSession: noop,
  onForkSession: noop, onLoadMoreSessions: noop, selectedSessionIds: null,
  onSetSessionSelection: noop, onToggleSessionSelected: noop, onCancelSessionSelection: noop,
  onDeleteSelectedSessions: noop, t, ...overrides,
});

const openList = async (count: number) => fireEvent.click(await screen.findByRole('button', { name: `Subagenti (${count})` }));
const subagentRows = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-subagent-row]')).map((row) => row.getAttribute('data-subagent-row'));
const frame = (event: Record<string, unknown>) => act(() => { mocks.listeners.forEach((listener) => listener(event as ServerEvent)); });
const setActivity = (sessionId: string, state: SessionActivityState) => mocks.activity.set(sessionId, state);

beforeEach(async () => {
  await i18n.changeLanguage('it');
  mocks.compact = false;
  mocks.activity = new Map();
  mocks.listeners.clear();
  mocks.sessionSubagents.mockReset();
  mocks.sessionSubagents.mockResolvedValue(reply([]));
  mocks.pinnedSessions.mockReset();
  mocks.setSessionPinned.mockReset();
});

const working = () => setActivity('regia', { activity: 'thinking', since: NOW });

test('only the subagents at work are counted and listed, the first started first', async () => {
  working();
  mocks.sessionSubagents.mockResolvedValue(reply([
    subagent('second', { startedAt: ago(30) }), subagent('done', { isRunning: false }), subagent('first', { startedAt: ago(90) }),
  ]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  await openList(2);
  assert.deepEqual(subagentRows(container), ['first', 'second']);
  assert.deepEqual(mocks.sessionSubagents.mock.calls, [['regia']], 'the idle session is not read');
  await openList(2);
  assert.deepEqual(subagentRows(container), []);
});

test('a session whose subagents have all finished shows nothing under it', async () => {
  working();
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('done', { isRunning: false })]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  await waitFor(() => assert.equal(mocks.sessionSubagents.mock.calls.length, 1));
  await act(async () => {});
  assert.equal(container.querySelectorAll('[data-subagent-toggle]').length, 0);
  assert.equal(screen.queryAllByRole('button', { name: /sotto Regia$/ }).length, 0, 'nor an arrow on its row');
});

test('a subagent of an idle session appears when it writes and leaves when it ends', async () => {
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1')]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  assert.equal(mocks.sessionSubagents.mock.calls.length, 0);
  const update = { kind: 'subagents_updated', sessionId: 'regia', agentId: 'a1', lastActivityAt: ago(0) };
  frame({ ...update, isRunning: true });
  await openList(1);
  assert.deepEqual(subagentRows(container), ['a1']);
  frame({ ...update, isRunning: false });
  assert.equal(container.querySelectorAll('[data-subagent-toggle], [data-subagent-row]').length, 0);
});

test('sessionActivityOnRow: a working session has a dot that says what it does, an idle one none', () => {
  setActivity('regia', { activity: 'thinking', since: NOW });
  setActivity('altra', { activity: 'idle', since: NOW });
  const { container } = render(<SidebarProjectSessions {...props()} />);

  const dotOf = (id: string) => container.querySelector(`[data-session-id="${id}"] [role="status"]`);
  assert.equal(dotOf('regia')?.getAttribute('aria-label'), 'agentActivity.thinking');
  assert.equal(dotOf('altra'), null);
});

test('renamePinSearchStillWork: rename, pin and filtering with subagents open', async () => {
  working();
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1')]));
  mocks.pinnedSessions.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.setSessionPinned.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  const onStartEditingSession = vi.fn();
  const onSessionSelect = vi.fn();
  const view = render(
    <SessionPinsProvider projects={[]}>
      <SidebarProjectSessions {...props({ onStartEditingSession, onSessionSelect })} />
    </SessionPinsProvider>,
  );
  await openList(1);
  await screen.findByText('Agente a1');

  // Rename with a double click on the title.
  const title = within(view.container.querySelector('[data-session-id="regia"]') as HTMLElement).getByText('Regia');
  fireEvent.click(title, { detail: 1 });
  fireEvent.click(title, { detail: 2 });
  fireEvent.doubleClick(title, { detail: 2 });
  assert.deepEqual(onStartEditingSession.mock.calls, [['project', 'regia', 'Regia']]);
  assert.equal(onSessionSelect.mock.calls.length, 1, 'opening the list is not a selection, a single click is');

  // A search narrows the sessions: the filtered-out row and its subagents go, the other row keeps its list.
  view.rerender(
    <SessionPinsProvider projects={[]}>
      <SidebarProjectSessions {...props({ sessions: [altra] })} />
    </SessionPinsProvider>,
  );
  assert.equal(screen.queryByText('Agente a1'), null);
  view.rerender(
    <SessionPinsProvider projects={[]}>
      <SidebarProjectSessions {...props()} />
    </SessionPinsProvider>,
  );
  assert.ok(await screen.findByText('Agente a1'), 'the open state of the row survives the filter');
});

test('renamePinSearchStillWork: a compact row is pinned from its options', async () => {
  working();
  mocks.compact = true;
  mocks.pinnedSessions.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.setSessionPinned.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1')]));
  render(
    <SessionPinsProvider projects={[]}>
      <SidebarProjectSessions {...props()} />
    </SessionPinsProvider>,
  );
  await openList(1);
  await screen.findByText('Agente a1');

  fireEvent.click(screen.getByRole('button', { name: /Regia$/, expanded: false }));
  const pin = await screen.findByRole('button', { name: 'Fissa' });
  await waitFor(() => assert.equal((pin as HTMLButtonElement).disabled, false));
  fireEvent.click(pin);
  await waitFor(() => assert.equal(mocks.setSessionPinned.mock.calls[0]?.[0], 'regia'));
});

test('openingASubagentRow: clicking a subagent row opens that subagent under its session, and its model is on it', async () => {
  working();
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1', { model: 'claude-haiku-4-5-20251001' })]));
  const open = vi.fn();
  const { container } = render(
    <SubagentNavigationProvider value={open}>
      <SidebarProjectSessions {...props()} />
    </SubagentNavigationProvider>,
  );
  await openList(1);
  const chip = container.querySelector('[data-subagent-model]');
  assert.equal(chip?.textContent, 'Haiku 4.5');
  assert.equal(chip?.getAttribute('title'), 'claude-haiku-4-5-20251001');
  fireEvent.click(container.querySelector('[data-subagent-row="a1"]') as HTMLElement);
  assert.deepEqual(open.mock.calls, [['regia', 'a1']]);
});
