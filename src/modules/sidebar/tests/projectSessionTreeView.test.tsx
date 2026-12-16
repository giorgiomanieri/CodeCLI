import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { TFunction } from 'i18next';
import { test, vi } from 'vitest';

import SidebarProjectSessions from '@/modules/sidebar/SidebarProjectSessions';
import type { SessionWithProvider } from '@/shared/types';

const compact = vi.hoisted(() => ({ value: false }));
const socket = vi.hoisted(() => ({ subscribe: () => () => {} }));
// The rows follow their subagents over the websocket, which is not under test here.
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => socket }));
// The sidebar reads every session's activity; the websocket behind it is not under test here.
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => new Map() }));
vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => compact.value }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set(['claude', 'codex']) }));
vi.mock('@/modules/sidebar/SessionOptions', () => ({ default: () => null }));

const t = ((key: string, options?: { session?: string }) => options?.session ? `${key} ${options.session}` : key) as TFunction;
const noop = () => {};
const root: SessionWithProvider = { id: 'root', summary: 'Original', __provider: 'claude' };
const child: SessionWithProvider = { id: 'child', summary: 'Alternative', __provider: 'claude', forkedFromSessionId: 'root' };
const leaf: SessionWithProvider = { id: 'leaf', summary: 'Experiment', __provider: 'claude', forkedFromSessionId: 'child' };
const unrelated: SessionWithProvider = { id: 'unrelated', summary: 'Other', __provider: 'codex' };
const sessions = [leaf, unrelated, child, root];

const props = (overrides: Partial<ComponentProps<typeof SidebarProjectSessions>> = {}): ComponentProps<typeof SidebarProjectSessions> => ({
  project: { projectId: 'project', displayName: 'Project', fullPath: '/workspace/project' },
  isExpanded: true, sessions, selectedSession: null, initialSessionsLoaded: true,
  hasMoreSessions: false, isLoadingMoreSessions: false,
  activeSessions: new Set(), backgroundSessionIds: new Set(), attentionSessionIds: new Set(),
  currentTime: new Date('2026-10-18T00:00:00Z'), sessionRenameId: null, sessionRenameDraft: '',
  onRenameDraftChange: noop, onStartEditingSession: noop, onCancelEditingSession: noop,
  onSaveEditingSession: noop, onProjectSelect: noop, onSessionSelect: noop, onArchiveSession: noop, onDeleteSession: noop,
  onForkSession: noop, onLoadMoreSessions: noop, selectedSessionIds: null,
  onSetSessionSelection: noop, onToggleSessionSelected: noop, onCancelSessionSelection: noop,
  onDeleteSelectedSessions: noop, t, ...overrides,
});
const rowIds = (container: HTMLElement) => Array.from(container.querySelectorAll('[data-session-id]')).map((row) => row.getAttribute('data-session-id'));

test.each([false, true])('Projects nests forks and preserves row actions in compact=%s', (isCompact) => {
  compact.value = isCompact;
  const select = vi.fn();
  const { container } = render(<SidebarProjectSessions {...props({ onSessionSelect: select })} />);
  assert.deepEqual(rowIds(container), ['root', 'child', 'leaf', 'unrelated']);
  assert.equal(container.querySelector('[data-session-id="leaf"]')?.getAttribute('data-fork-depth'), '2');
  assert.equal(container.querySelector('[data-session-id="child"]')?.getAttribute('data-parent-session-id'), 'root');
  assert.equal(container.querySelector('[data-session-id="root"]')?.getAttribute('data-fork-branch'), 'true');
  assert.equal(container.querySelector('[data-session-id="child"]')?.getAttribute('data-fork-branch'), 'true');
  assert.equal(container.querySelector('[data-session-id="leaf"]')?.getAttribute('data-fork-branch'), null);

  fireEvent.click(screen.getByText('Experiment'));
  assert.deepEqual(select.mock.calls, [[leaf, 'project']]);
  select.mockClear();
  const collapse = screen.getByRole('button', { name: 'sessions.collapseBranch Original' });
  fireEvent.click(collapse);
  assert.deepEqual(rowIds(container), ['root', 'unrelated']);
  assert.equal(select.mock.calls.length, 0);
  assert.equal(collapse.getAttribute('aria-expanded'), 'false');
  fireEvent.click(screen.getByRole('button', { name: 'sessions.expandBranch Original' }));
  assert.deepEqual(rowIds(container), ['root', 'child', 'leaf', 'unrelated']);
});

test.each([false, true])('adding and removing forks preserves session cards in compact=%s', (isCompact) => {
  compact.value = isCompact;
  const initial = props({
    sessions: [root, unrelated, { ...child, forkedFromSessionId: undefined }],
    selectedSession: root,
    activeSessions: new Set(['unrelated']),
  });
  const { container, rerender } = render(<SidebarProjectSessions {...initial} />);
  const row = (id: string) => container.querySelector(`[data-session-id="${id}"]`)!;
  const cards = () => [root, unrelated, child].map(({ id }) => row(id).lastElementChild!.outerHTML);
  const before = cards();
  const unrelatedRow = row(unrelated.id).outerHTML;
  assert.equal(container.querySelector('[data-fork-connector]'), null);

  rerender(<SidebarProjectSessions {...initial} sessions={[root, unrelated, child]} />);
  assert.ok(container.querySelector('[data-fork-connector]'));
  assert.deepEqual(cards(), before);
  assert.equal(row(unrelated.id).outerHTML, unrelatedRow);

  rerender(<SidebarProjectSessions {...initial} />);
  assert.equal(container.querySelector('[data-fork-connector]'), null);
  assert.deepEqual(cards(), before);
});

test.each([root, leaf])('the mobile fork tree archives $id without selecting or deleting it', async (session) => {
  compact.value = true;
  const onArchiveSession = vi.fn();
  const onDeleteSession = vi.fn();
  const onSessionSelect = vi.fn();
  render(<SidebarProjectSessions {...props({
    sessions: [{ ...leaf, forkAncestors: [child, root] }],
    onArchiveSession, onDeleteSession, onSessionSelect,
  })} />);

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: `sessionOptions.titleFor ${session.summary}` }));
  });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'sessionOptions.archive' }));

  assert.deepEqual(onArchiveSession.mock.calls, [[session.id]]);
  assert.equal(onDeleteSession.mock.calls.length, 0);
  assert.equal(onSessionSelect.mock.calls.length, 0);
  assert.equal(screen.queryByRole('dialog'), null);
});

test.each([false, true])('fork connectors identify siblings and terminate the family in compact=%s', (isCompact) => {
  compact.value = isCompact;
  const second = { ...child, id: 'second', summary: 'Second fork', forkedFromSessionId: 'root' };
  const last = { ...second, id: 'last', summary: 'Last fork' };
  const initial = props({ sessions: [leaf, second, last, child, root, unrelated] });
  const { container, rerender } = render(<SidebarProjectSessions {...initial} />);
  const row = (id: string) => container.querySelector(`[data-session-id="${id}"]`)!;
  const connector = (id: string) => row(id).querySelector('[data-fork-connector]')?.getAttribute('data-fork-connector');

  assert.deepEqual(rowIds(container), ['root', 'child', 'leaf', 'second', 'last', 'unrelated']);
  assert.equal(connector('root'), undefined);
  assert.equal(connector('child'), 'branch');
  assert.equal(connector('second'), 'branch');
  assert.equal(connector('last'), 'last');
  assert.equal(connector('leaf'), 'last');
  assert.ok(row('leaf').querySelector('[data-fork-continuation="1"]'), 'the root rail continues through nested descendants to its remaining children');
  assert.equal(row('unrelated').querySelector('[data-fork-continuation]'), null);

  fireEvent.click(screen.getByRole('button', { name: 'sessions.collapseBranch Alternative' }));
  assert.equal(row('child').querySelector('[data-fork-stem]'), null);
  assert.equal(connector('child'), 'branch');
  assert.equal(connector('last'), 'last');

  rerender(<SidebarProjectSessions {...initial} sessions={initial.sessions.filter((session) => session.id !== 'last')} />);
  assert.equal(connector('second'), 'last', 'removing the last fork terminates the line at its previous sibling');
  fireEvent.click(screen.getByRole('button', { name: 'sessions.collapseBranch Original' }));
  assert.deepEqual(rowIds(container), ['root', 'unrelated']);
  assert.equal(container.querySelector('[data-fork-connector]'), null);
  assert.equal(container.querySelector('[data-fork-stem]'), null);
});

test('selecting or renaming a hidden descendant opens its complete ancestry', () => {
  compact.value = false;
  const initial = props();
  const { container, rerender } = render(<SidebarProjectSessions {...initial} />);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.collapseBranch Alternative' }));
  fireEvent.click(screen.getByRole('button', { name: 'sessions.collapseBranch Original' }));
  rerender(<SidebarProjectSessions {...initial} selectedSession={leaf} />);
  assert.deepEqual(rowIds(container), ['root', 'child', 'leaf', 'unrelated']);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.collapseBranch Original' }));
  rerender(<SidebarProjectSessions {...initial} selectedSession={leaf} sessionRenameId="leaf" />);
  assert.ok(container.querySelector('[data-session-id="leaf"]'));
});

test('an off-page source is shown once, and a newly selected fork opens its collapsed source', () => {
  compact.value = false;
  const initial = props({ sessions: [child, root] });
  const { container, rerender } = render(<SidebarProjectSessions {...initial} />);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.collapseBranch Original' }));
  const fork = { ...leaf, forkAncestors: [child, root] };
  rerender(<SidebarProjectSessions {...initial} sessions={[fork]} selectedSession={fork} hasMoreSessions />);
  assert.deepEqual(rowIds(container), ['root', 'child', 'leaf']);
  const loadMore = screen.getByRole('button', { name: 'sessions.loadMore' });
  assert.ok(loadMore);
});

test('live activity and title updates preserve a user collapse around the selected fork', () => {
  compact.value = false;
  const dated = sessions.map((session) => ({ ...session, lastActivity: '2026-10-17T00:00:00Z' }));
  const initial = props({ sessions: dated, selectedSession: leaf });
  const { container, rerender } = render(<SidebarProjectSessions {...initial} />);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.collapseBranch Original' }));
  rerender(<SidebarProjectSessions {...initial} sessions={dated.map((session) => session.id === 'leaf'
    ? { ...session, summary: 'Updated experiment', lastActivity: new Date().toISOString() }
    : session)} />);
  assert.deepEqual(rowIds(container), ['root', 'unrelated']);
});

test('bulk selection includes displayed ancestor context and hidden forks, excluding responding sessions', () => {
  compact.value = false;
  const onSetSessionSelection = vi.fn();
  render(<SidebarProjectSessions {...props({
    sessions: [{ ...leaf, forkAncestors: [child, root] }], selectedSessionIds: new Set(),
    activeSessions: new Set(['child']), onSetSessionSelection, hasMoreSessions: true,
  })} />);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.selectAllLoaded' }));
  assert.deepEqual([...onSetSessionSelection.mock.calls[0][0].sessionIds], ['root', 'leaf']);
});
