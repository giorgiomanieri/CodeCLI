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
 * The third level of the sidebar: a session row opens a list of its subagents,
 * read when first opened, newest activity first, and kept fresh by
 * `subagents_updated` frames.
 */

const mocks = vi.hoisted(() => ({
  compact: false,
  activity: new Map<string, unknown>(),
  listener: null as ((event: unknown) => void) | null,
  sessionSubagents: vi.fn(),
  pinnedSessions: vi.fn(),
  setSessionPinned: vi.fn(),
}));

vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => mocks.compact }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set(['claude']) }));
vi.mock('@/modules/sidebar/SessionOptions', () => ({ default: () => null }));
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => mocks.activity }));
vi.mock('@/shared/context/WebSocketContext', () => ({
  useWebSocket: () => ({
    subscribe: (fn: (event: unknown) => void) => {
      mocks.listener = fn;
      return () => { mocks.listener = null; };
    },
  }),
}));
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
const NOW = Date.parse('2026-12-14T12:00:00Z');
const regia: SessionWithProvider = { id: 'regia', summary: 'Regia', __provider: 'claude', subagentCount: 2, lastActivity: '2026-12-10T10:00:00Z' };
const altra: SessionWithProvider = { id: 'altra', summary: 'Altra', __provider: 'claude', subagentCount: 0, lastActivity: '2026-12-09T10:00:00Z' };

const subagent = (agentId: string, lastActivityAt: string, description: string | null = `Agente ${agentId}`): SubagentSummary => ({
  agentId, description, subagentType: 'general-purpose', startedAt: null, lastActivityAt, messageCount: 3,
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

const toggleFor = (name: string) => screen.getByRole('button', { name: new RegExp(`sotto ${name}$`) });
const subagentRows = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-subagent-row]')).map((row) => row.getAttribute('data-subagent-row'));
const frame = (event: Record<string, unknown>) => act(() => { mocks.listener?.(event as ServerEvent); });
const setActivity = (sessionId: string, state: SessionActivityState) => mocks.activity.set(sessionId, state);

beforeEach(async () => {
  await i18n.changeLanguage('it');
  mocks.compact = false;
  mocks.activity = new Map();
  mocks.listener = null;
  mocks.sessionSubagents.mockReset();
  mocks.sessionSubagents.mockResolvedValue(reply([]));
  mocks.pinnedSessions.mockReset();
  mocks.setSessionPinned.mockReset();
});

test('expandsAndLoadsSubagentsOnce: nothing is read until a row opens, and reopening does not read again', async () => {
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1', '2026-12-14T11:00:00Z')]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  assert.equal(mocks.sessionSubagents.mock.calls.length, 0);

  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a1']));
  assert.deepEqual(mocks.sessionSubagents.mock.calls, [['regia']]);
  assert.equal(toggleFor('Regia').getAttribute('aria-expanded'), 'true');

  fireEvent.click(screen.getByRole('button', { name: /Nascondi cosa c'è sotto Regia/ }));
  assert.deepEqual(subagentRows(container), []);
  fireEvent.click(toggleFor('Regia'));
  assert.deepEqual(subagentRows(container), ['a1']);
  assert.equal(mocks.sessionSubagents.mock.calls.length, 1);
});

test('only a session with subagents has an arrow, and its group says how many they are', async () => {
  render(<SidebarProjectSessions {...props()} />);
  assert.equal(screen.queryByRole('button', { name: /sotto Altra$/ }), null);
  fireEvent.click(toggleFor('Regia'));
  assert.ok(await screen.findByRole('button', { name: 'Subagenti (2)' }));
});

test('an empty list says there are no subagents', async () => {
  render(<SidebarProjectSessions {...props()} />);
  fireEvent.click(toggleFor('Regia'));
  await screen.findByText('Nessun subagente');
});

test('newestFirst: dozens of subagents are listed by last activity, most recent first', async () => {
  const many = Array.from({ length: 40 }, (_, i) => subagent(`a${i}`, new Date(NOW - i * 60_000).toISOString()));
  mocks.sessionSubagents.mockResolvedValue(reply([...many].sort(() => 0.5 - Math.random())));
  const { container } = render(<SidebarProjectSessions {...props()} />);

  fireEvent.click(toggleFor('Regia'));

  await waitFor(() => assert.equal(subagentRows(container).length, 40));
  assert.deepEqual(subagentRows(container), many.map((s) => s.agentId));
});

test('liveUpdateAddsSubagent: a new subagent appears, a known one moves up, other sessions are ignored', async () => {
  mocks.sessionSubagents.mockResolvedValue(reply([
    subagent('a1', '2026-12-14T11:00:00Z'), subagent('a2', '2026-12-14T10:00:00Z'),
  ]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a1', 'a2']));

  frame({ kind: 'subagents_updated', sessionId: 'altra', agentId: 'zz', lastActivityAt: '2026-12-14T11:59:00Z' });
  assert.equal(mocks.sessionSubagents.mock.calls.length, 1);

  frame({ kind: 'subagents_updated', sessionId: 'regia', agentId: 'a2', lastActivityAt: '2026-12-14T11:30:00Z' });
  assert.deepEqual(subagentRows(container), ['a2', 'a1']);
  assert.equal(mocks.sessionSubagents.mock.calls.length, 1, 'a known subagent is not read again');

  mocks.sessionSubagents.mockResolvedValue(reply([
    subagent('a3', '2026-12-14T11:45:00Z'), subagent('a2', '2026-12-14T11:30:00Z'), subagent('a1', '2026-12-14T11:00:00Z'),
  ]));
  frame({ kind: 'subagents_updated', sessionId: 'regia', agentId: 'a3', lastActivityAt: '2026-12-14T11:45:00Z' });
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a3', 'a2', 'a1']));
});

test('activeSubagentShowsIcon: recent activity under a working session shows the tool icon', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(NOW);
    setActivity('regia', { activity: 'thinking', since: NOW });
    mocks.sessionSubagents.mockResolvedValue(reply([
      subagent('fresh', new Date(NOW - 5_000).toISOString()),
      subagent('stale', new Date(NOW - 60_000).toISOString()),
    ]));
    const { container } = render(<SidebarProjectSessions {...props()} />);
    fireEvent.click(toggleFor('Regia'));
    await waitFor(() => assert.deepEqual(subagentRows(container), ['fresh', 'stale']));

    const fresh = container.querySelector('[data-subagent-row="fresh"]') as HTMLElement;
    const stale = container.querySelector('[data-subagent-row="stale"]') as HTMLElement;
    assert.equal(fresh.querySelector('[data-activity="tool"]') !== null, true);
    assert.equal(stale.querySelector('[data-activity]'), null);
  } finally {
    vi.useRealTimers();
  }
});

test('activeSubagentShowsIcon: an idle parent session means no subagent is shown as active', async () => {
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('fresh', new Date().toISOString())]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['fresh']));
  assert.equal(container.querySelector('[data-subagent-row] [data-activity]'), null);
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
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1', '2026-12-14T11:00:00Z')]));
  mocks.pinnedSessions.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.setSessionPinned.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  const onStartEditingSession = vi.fn();
  const onSessionSelect = vi.fn();
  const view = render(
    <SessionPinsProvider projects={[]}>
      <SidebarProjectSessions {...props({ onStartEditingSession, onSessionSelect })} />
    </SessionPinsProvider>,
  );
  fireEvent.click(toggleFor('Regia'));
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
  mocks.compact = true;
  mocks.pinnedSessions.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.setSessionPinned.mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1', '2026-12-14T11:00:00Z')]));
  render(
    <SessionPinsProvider projects={[]}>
      <SidebarProjectSessions {...props()} />
    </SessionPinsProvider>,
  );
  fireEvent.click(toggleFor('Regia'));
  await screen.findByText('Agente a1');

  fireEvent.click(screen.getByRole('button', { name: /Regia$/, expanded: false }));
  const pin = await screen.findByRole('button', { name: 'Fissa' });
  await waitFor(() => assert.equal((pin as HTMLButtonElement).disabled, false));
  fireEvent.click(pin);
  await waitFor(() => assert.equal(mocks.setSessionPinned.mock.calls[0]?.[0], 'regia'));
});

test('openingASubagentRow: clicking a subagent row opens that subagent under its session', async () => {
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1', '2026-12-14T11:00:00Z')]));
  const open = vi.fn();
  const { container } = render(
    <SubagentNavigationProvider value={open}>
      <SidebarProjectSessions {...props()} />
    </SubagentNavigationProvider>,
  );
  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a1']));

  fireEvent.click(container.querySelector('[data-subagent-row="a1"]') as HTMLElement);
  assert.deepEqual(open.mock.calls, [['regia', 'a1']]);
});

test('showsTheModelOfEachSubagent: the family is on the row, the full id in its tooltip, and nothing when unknown', async () => {
  mocks.sessionSubagents.mockResolvedValue(reply([
    { ...subagent('a1', '2026-12-14T11:00:00Z'), model: 'claude-haiku-4-5-20251001' },
    { ...subagent('a2', '2026-12-14T10:00:00Z'), model: null },
  ]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a1', 'a2']));

  const chip = container.querySelector('[data-subagent-row="a1"] [data-subagent-model]');
  assert.equal(chip?.textContent, 'Haiku 4.5');
  assert.equal(chip?.getAttribute('title'), 'claude-haiku-4-5-20251001');
  assert.equal(container.querySelector('[data-subagent-row="a2"] [data-subagent-model]'), null);
});

test('readsTheListAgainWhenAModelWasStillUnknown: a subagent that had not replied gets its model on its next update', async () => {
  mocks.sessionSubagents.mockResolvedValueOnce(reply([{ ...subagent('a1', '2026-12-14T11:00:00Z'), model: null }]));
  mocks.sessionSubagents.mockResolvedValue(reply([{ ...subagent('a1', '2026-12-14T11:01:00Z'), model: 'claude-opus-5-5' }]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a1']));
  assert.equal(container.querySelector('[data-subagent-model]'), null);

  frame({ kind: 'subagents_updated', sessionId: 'regia', agentId: 'a1', lastActivityAt: '2026-12-14T11:01:00Z' });
  await waitFor(() => assert.equal(container.querySelector('[data-subagent-row="a1"] [data-subagent-model]')?.textContent, 'Opus 5.5'));
  assert.equal(mocks.sessionSubagents.mock.calls.length, 2);
});

test('closedListStopsReading: updates while a list is closed read nothing, and reopening reads once', async () => {
  mocks.sessionSubagents.mockResolvedValue(reply([subagent('a1', '2026-12-14T11:00:00Z')]));
  const { container } = render(<SidebarProjectSessions {...props()} />);
  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a1']));
  fireEvent.click(screen.getByRole('button', { name: /Nascondi cosa c'è sotto Regia/ }));

  frame({ kind: 'subagents_updated', sessionId: 'regia', agentId: 'a2', lastActivityAt: '2026-12-14T11:30:00Z' });
  frame({ kind: 'subagents_updated', sessionId: 'regia', agentId: 'a3', lastActivityAt: '2026-12-14T11:40:00Z' });
  frame({ kind: 'websocket_reconnected', timestamp: 1 });
  assert.equal(mocks.sessionSubagents.mock.calls.length, 1, 'nothing is read while closed');

  mocks.sessionSubagents.mockResolvedValue(reply([
    subagent('a3', '2026-12-14T11:40:00Z'), subagent('a2', '2026-12-14T11:30:00Z'), subagent('a1', '2026-12-14T11:00:00Z'),
  ]));
  fireEvent.click(toggleFor('Regia'));
  await waitFor(() => assert.deepEqual(subagentRows(container), ['a3', 'a2', 'a1']));
  assert.equal(mocks.sessionSubagents.mock.calls.length, 2, 'one read on reopening');
});
