import assert from 'node:assert/strict';

import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { useState } from 'react';
import type { TFunction } from 'i18next';
import { beforeEach, test, vi } from 'vitest';

import type { Project, RecentConversationListItem, SessionRowActions, SidebarProjectListProps } from '@/shared/types';
import { SessionPinsProvider } from '@/modules/sidebar/SessionPinsProvider';
import { useSessionPins } from '@/modules/sidebar/hooks/useSessionPins';
import SidebarContent from '@/modules/sidebar/SidebarContent';

const mocks = vi.hoisted(() => ({
  load: vi.fn(), save: vi.fn(), compact: false,
}));
// The sidebar reads every session's activity; the websocket behind it is not under test here.
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => new Map() }));
vi.mock('@/shared/api', () => ({
  api: { pinnedSessions: mocks.load, setSessionPinned: mocks.save },
}));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({
  useSessionForkingProviders: () => new Set(['claude', 'codex']),
}));
vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => mocks.compact }));
vi.mock('@/modules/sidebar/SidebarHeader', () => ({ default: () => null }));
vi.mock('@/modules/sidebar/SidebarFooter', () => ({ default: () => null }));

const t = ((key: string, fallback?: string | { defaultValue?: string; session?: string }) =>
  typeof fallback === 'string'
    ? fallback
    : fallback?.defaultValue ?? (key === 'sessionOptions.titleFor' ? `${key} ${fallback?.session}` : key)) as TFunction;
const noop = () => {};
const EMPTY_PROJECTS: Project[] = [];
const NOW = new Date('2026-10-23T12:00:00Z');
const conversation = (sessionId: string): RecentConversationListItem => ({
  sessionId, provider: 'codex', projectId: 'project-1', projectDisplayName: 'Project one',
  sessionTitle: `Title ${sessionId}`, createdAt: null, lastActivity: '2026-10-23T11:00:00Z',
});
const A = conversation('a'), B = conversation('b');
const PROJECTS: Project[] = [{
  projectId: 'project-1', fullPath: '/workspace/one', displayName: 'Project one',
  sessions: [{ id: 'a', summary: A.sessionTitle, __provider: 'codex' }, { id: 'b', summary: B.sessionTitle, __provider: 'codex' }],
  sessionMeta: { total: 2, hasMore: false },
}];
const actions: SessionRowActions = {
  activeRename: null, activeSessions: new Set(), backgroundSessionIds: new Set(), attentionSessionIds: new Set(),
  onRenameDraftChange: noop, onStartEditingSession: noop, onCancelEditingSession: noop,
  onSaveEditingSession: noop, onArchiveSession: noop, onDeleteSession: noop,
};
const listProps: SidebarProjectListProps = {
  ...actions, projects: PROJECTS, filteredProjects: PROJECTS, selectedProject: null, selectedSession: null,
  isLoading: false, loadingProgress: null, isProjectExpanded: () => true,
  initialSessionsLoaded: new Set(['project-1']), currentTime: NOW, deletingProjects: new Set(),
  getProjectSessions: (project) => (project.sessions ?? []).map((session) => ({ ...session, __provider: session.__provider ?? 'codex' })),
  onLoadMoreSessions: noop, loadingMoreProjects: new Set(), isProjectStarred: () => false,
  onToggleProject: noop, onProjectSelect: noop, onToggleStarProject: noop,
  onStartEditingProject: noop, onCancelEditingProject: noop, onSaveProjectName: noop, onDeleteProject: noop,
  onSessionSelect: noop, onNewSession: noop, sessionSelection: null, onSetSessionSelection: noop,
  onToggleSessionSelected: noop, onCancelSessionSelection: noop, onDeleteSelectedSessions: noop, t,
  onSelectSessionRange: noop, selectedProjectIds: new Set(), onToggleProjectSelected: noop, onSelectProjectRange: noop,
  onCancelProjectSelection: noop, onStarSelectedProjects: noop, onRemoveSelectedProjects: noop,
};
const contentProps = (mode: 'projects' | 'pinned' | 'running'): ComponentProps<typeof SidebarContent> => ({
  isPWA: false, isMobile: false, runningSessionsCount: 0,
  archivedProjects: [], archivedSessions: [], archivedSessionsCount: 0, isArchivedSessionsLoading: false,
  searchFilter: '', onSearchFilterChange: noop, onClearSearchFilter: noop, searchMode: mode,
  onSearchModeChange: noop, searchInMessages: false, onSearchInMessagesChange: noop, conversationResults: null, isSearching: false, searchProgress: null,
  onRestoreArchivedProject: noop, 
  onArchivedSessionClick: noop, onRestoreArchivedSession: noop, onDeleteArchivedSession: noop,
  onConversationResultClick: noop, onRefresh: noop, isRefreshing: false, onNewSession: noop, onCreateProject: noop,
  onCollapseSidebar: noop, updateAvailable: false, restartRequired: false, releaseInfo: null,
  latestVersion: null, onShowVersionModal: noop, onShowSettings: noop,
  projectListProps: mode === 'projects' ? listProps : { ...listProps, isFiltered: true, isPinnedOnly: mode === 'pinned', emptyMessage: 'none' }, t,
});
const response = (sessions: RecentConversationListItem[]) => ({ ok: true, json: async () => ({ data: { sessions } }) });
const wrapper = ({ children }: { children: ReactNode }) => <SessionPinsProvider projects={EMPTY_PROJECTS}>{children}</SessionPinsProvider>;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

const isPinned = (id: string) => Boolean(document.querySelector(`[data-session-id="${id}"] [data-session-pinned]`));
/** Pins or unpins a session from its menu: the right click one, or the sheet of a phone. */
const togglePin = async (id: string, label: 'Pin' | 'Unpin') => {
  if (mocks.compact) fireEvent.click(screen.getByRole('button', { name: `sessionOptions.titleFor Title ${id}` }));
  else fireEvent.contextMenu(screen.getByText(`Title ${id}`));
  const entry = () => (mocks.compact
    ? screen.getByRole('button', { name: `contextMenu.${label.toLowerCase()}` })
    : screen.getByRole('menuitem', { name: label }));
  await waitFor(() => assert.equal(entry().hasAttribute('disabled'), false));
  fireEvent.click(entry());
};

beforeEach(() => {
  mocks.compact = false;
  mocks.load.mockReset().mockResolvedValue(response([A]));
  mocks.save.mockReset().mockResolvedValue(response([]));
});

test('pins come first in their own project, with a star', async () => {
  mocks.load.mockResolvedValue(response([B]));
  render(<SessionPinsProvider projects={PROJECTS}><SidebarContent {...contentProps('projects')} /></SessionPinsProvider>);
  await waitFor(() => assert.equal(isPinned('b'), true), { timeout: 4000 });
  assert.equal(isPinned('a'), false);
  assert.deepEqual([...screen.getByTestId('project-session-tree').querySelectorAll('[data-session-id]')].map((row) => row.getAttribute('data-session-id')), ['b', 'a']);
  assert.equal(screen.getAllByText('Title b').length, 1);
});

test('the pinned filter lists the pins alone, also those beyond the loaded pages, and empties as they go', async () => {
  mocks.load.mockResolvedValue(response([conversation('older'), B]));
  mocks.save.mockResolvedValueOnce(response([conversation('older')])).mockResolvedValueOnce(response([]));
  render(<SessionPinsProvider projects={PROJECTS}><SidebarContent {...contentProps('pinned')} /></SessionPinsProvider>);
  await screen.findByText('Title older');
  assert.ok(screen.getByText('Project one'));
  assert.ok(screen.getByText('Title b'));
  assert.equal(Boolean(screen.queryByText('Title a')), false);
  await togglePin('b', 'Unpin');
  await waitFor(() => assert.equal(Boolean(screen.queryByText('Title b')), false));
  await togglePin('older', 'Unpin');
  await screen.findByText('none');
  assert.equal(Boolean(screen.queryByText('Project one')), false);
});

test('project pins remain scoped to their owner and include older pages without altering pagination', async () => {
  const c = { ...conversation('c'), projectId: 'project-2', projectDisplayName: 'Project two' };
  const older = conversation('older');
  const projects: Project[] = [
    { ...PROJECTS[0], sessionMeta: { total: 20, hasMore: true } },
    { projectId: 'project-2', fullPath: '/workspace/two', displayName: 'Project two', sessions: [
      { id: 'd', summary: 'Title d', __provider: 'codex' },
      { id: 'c', summary: c.sessionTitle, __provider: 'codex' },
    ], sessionMeta: { total: 2, hasMore: false } },
  ];
  mocks.load.mockResolvedValue(response([c, older, B]));
  const more = vi.fn();
  const props = contentProps('projects');
  props.projectListProps = { ...listProps, projects, filteredProjects: projects,
    initialSessionsLoaded: new Set(['project-1', 'project-2']), onLoadMoreSessions: more };
  render(<SessionPinsProvider projects={projects}><SidebarContent {...props} /></SessionPinsProvider>);
  await waitFor(() => assert.ok(screen.queryByText('Title older')));
  const trees = screen.getAllByTestId('project-session-tree');
  const ids = (tree: HTMLElement) => [...tree.querySelectorAll('[data-session-id]')].map((row) => row.getAttribute('data-session-id'));
  assert.deepEqual(ids(trees[0]), ['older', 'b', 'a']);
  assert.deepEqual(ids(trees[1]), ['c', 'd']);
  assert.equal(screen.getAllByText('Title c').length, 1);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.loadMore' }));
  assert.deepEqual(more.mock.calls, [['project-1']]);
});

test.each([false, true])('pinning any family member preserves its tree and marks only explicit pins in compact=%s', async (compact) => {
  mocks.compact = compact;
  const projects: Project[] = [{ ...PROJECTS[0], sessions: [
    { id: 'newest', summary: 'Newest', __provider: 'codex' },
    { id: 'c', summary: 'Title c', __provider: 'codex', forkedFromSessionId: 'b' },
    { id: 'b', summary: 'Title b', __provider: 'codex', forkedFromSessionId: 'a' },
    { id: 'sibling', summary: 'Sibling', __provider: 'codex', forkedFromSessionId: 'a' },
    { id: 'a', summary: 'Title a', __provider: 'codex' },
  ] }];
  let savedPins: RecentConversationListItem[] = [];
  mocks.load.mockResolvedValue(response([]));
  mocks.save.mockImplementation(async (id: string, pinned: boolean) => {
    savedPins = pinned ? [conversation(id), ...savedPins] : savedPins.filter((pin) => pin.sessionId !== id);
    return response(savedPins);
  });
  const props = contentProps('projects');
  props.projectListProps = { ...listProps, projects, filteredProjects: projects };
  render(<SessionPinsProvider projects={projects}><SidebarContent {...props} /></SessionPinsProvider>);
  const tree = screen.getByTestId('project-session-tree');
  const treeUi = within(tree);
  const rows = () => [...tree.querySelectorAll('[data-session-id]')]
    .map((row) => [row.getAttribute('data-session-id'), row.getAttribute('data-parent-session-id'), row.getAttribute('data-fork-depth')]);
  const family = [['a', null, '0'], ['b', 'a', '1'], ['c', 'b', '2'], ['sibling', 'a', '1']];
  const newest = ['newest', null, '0'];
  const pinnedRows = () => tree.querySelectorAll('[data-session-pinned]').length;
  assert.deepEqual(rows(), [newest, ...family]);

  for (const id of ['a', 'b', 'c']) {
    await togglePin(id, 'Pin');
    await waitFor(() => assert.deepEqual(rows(), [...family, newest]));
    assert.deepEqual(['a', 'b', 'c'].filter(isPinned), [id]);
    assert.equal(tree.querySelector('[data-session-id="b"] [data-fork-connector]')?.getAttribute('data-fork-connector'), 'branch');
    assert.equal(tree.querySelector('[data-session-id="sibling"] [data-fork-connector]')?.getAttribute('data-fork-connector'), 'last');
    fireEvent.click(within(tree.querySelector('[data-session-id="a"]') as HTMLElement).getByRole('button', { name: 'sessions.collapseBranch' }));
    assert.deepEqual(rows(), [family[0], newest]);
    fireEvent.click(treeUi.getByRole('button', { name: 'sessions.expandBranch' }));
    assert.deepEqual(rows(), [...family, newest]);
    await togglePin(id, 'Unpin');
    await waitFor(() => assert.deepEqual(rows(), [newest, ...family]));
    assert.equal(pinnedRows(), 0);
  }

  // Removing one of multiple explicit pins must keep the family lifted.
  await togglePin('a', 'Pin');
  await waitFor(() => assert.equal(isPinned('a'), true));
  await togglePin('c', 'Pin');
  await waitFor(() => assert.equal(isPinned('c'), true));
  await togglePin('a', 'Unpin');
  await waitFor(() => assert.equal(isPinned('a'), false));
  assert.deepEqual(rows(), [...family, newest]);
  assert.equal(pinnedRows(), 1);
  await togglePin('c', 'Unpin');
  await waitFor(() => assert.deepEqual(rows(), [newest, ...family]));
}, 15_000);

test('an off-page pinned ancestor keeps its own parent and paginated descendants', async () => {
  const projects: Project[] = [{ ...PROJECTS[0], sessions: [
    { id: 'newest', summary: 'Newest', __provider: 'codex' },
    { id: 'c', summary: 'Title c', __provider: 'codex', forkedFromSessionId: 'b', forkAncestors: [
      { id: 'b', summary: 'Old title b', __provider: 'codex', forkedFromSessionId: 'a' },
      { id: 'a', summary: 'Title a', __provider: 'codex' },
    ] },
  ], sessionMeta: { total: 30, hasMore: true } }];
  mocks.load.mockResolvedValue(response([B]));
  const props = contentProps('projects');
  const more = vi.fn();
  props.projectListProps = { ...listProps, projects, filteredProjects: projects, onLoadMoreSessions: more };
  render(<SessionPinsProvider projects={projects}><SidebarContent {...props} /></SessionPinsProvider>);
  await waitFor(() => assert.equal(isPinned('b'), true));
  const tree = screen.getByTestId('project-session-tree');
  assert.deepEqual([...tree.querySelectorAll('[data-session-id]')].map((row) => [
    row.getAttribute('data-session-id'), row.getAttribute('data-parent-session-id'), row.getAttribute('data-fork-depth'),
  ]), [['a', null, '0'], ['b', 'a', '1'], ['c', 'b', '2'], ['newest', null, '0']]);
  assert.equal(tree.querySelectorAll('[data-session-pinned]').length, 1);
  assert.equal(screen.getAllByText('Title b').length, 1);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.loadMore' }));
  assert.deepEqual(more.mock.calls, [['project-1']]);
});

test('renaming a pinned project row opens one editor in its project', async () => {
  function RenameHarness() {
    const [activeRename, setActiveRename] = useState<SessionRowActions['activeRename']>(null);
    const props = contentProps('projects');
    props.projectListProps = {
      ...listProps, activeRename,
      onStartEditingSession: (projectId, id, draft) => setActiveRename({ target: 'session', projectId, id, draft }),
    };
    return <SessionPinsProvider projects={PROJECTS}><SidebarContent {...props} /></SessionPinsProvider>;
  }
  render(<RenameHarness />);
  await waitFor(() => assert.equal(isPinned('a'), true));
  const pinned = screen.getByTestId('project-session-tree');
  fireEvent.contextMenu(within(pinned).getByText('Title a'));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
  assert.equal(screen.getAllByRole('textbox').length, 1);
  assert.ok(within(pinned).getByRole('textbox'));
});

test('a phone pins from the options of the row, which does not select the session', async () => {
  mocks.compact = true;
  const select = vi.fn();
  const props = contentProps('projects');
  props.projectListProps = { ...listProps, onSessionSelect: select };
  mocks.load.mockResolvedValue(response([]));
  mocks.save.mockResolvedValue(response([B]));
  render(<SessionPinsProvider projects={PROJECTS}><SidebarContent {...props} /></SessionPinsProvider>);
  await togglePin('b', 'Pin');
  await waitFor(() => assert.equal(isPinned('b'), true));
  assert.deepEqual([...screen.getByTestId('project-session-tree').querySelectorAll('[data-session-id]')].map((row) => row.getAttribute('data-session-id')), ['b', 'a']);
  assert.equal(screen.getAllByText('Title b').length, 1);
  assert.equal(select.mock.calls.length, 0);
  assert.deepEqual(mocks.save.mock.calls.map(([id, pinned]) => [id, pinned]), [['b', true]]);
});

test('the search in the messages shows the text it found and opens that message', async () => {
  const props = contentProps('projects');
  const open = vi.fn();
  const match = { role: 'user', snippet: 'A matched message', highlights: [], timestamp: '2026-10-23T11:00:00Z' };
  props.onConversationResultClick = open;
  props.searchFilter = 'matched';
  props.conversationResults = {
    query: 'matched', titleResults: [], totalMatches: 1,
    results: [{ projectId: 'project-1', projectName: 'one', projectDisplayName: 'Project one',
      sessions: [{ sessionId: 'b', provider: 'codex', sessionSummary: 'Title b', matches: [match] }] }],
  };
  const { rerender } = render(<SessionPinsProvider projects={PROJECTS}><SidebarContent {...props} /></SessionPinsProvider>);
  assert.equal(screen.queryByText(match.snippet), null, 'only when asked to look in the messages');
  rerender(<SessionPinsProvider projects={PROJECTS}><SidebarContent {...props} searchInMessages /></SessionPinsProvider>);
  fireEvent.click(await screen.findByText(match.snippet));
  assert.deepEqual(open.mock.calls, [['project-1', 'b', 'codex', match.timestamp, match.snippet]]);
});

test('an older in-flight refresh cannot reinsert a session after unpin', async () => {
  const { result } = renderHook(() => useSessionPins(), { wrapper });
  await waitFor(() => assert.equal(result.current?.ready, true));
  const stale = deferred<ReturnType<typeof response>>();
  mocks.load.mockReturnValueOnce(stale.promise);
  let oldRead!: Promise<void>;
  act(() => { oldRead = result.current!.refresh(); });
  await act(async () => { await result.current!.setPinned('a', false); });
  await act(async () => { stale.resolve(response([A])); await oldRead; });
  assert.deepEqual(result.current?.sessions, []);
});

test('a failed save keeps the original pin and exposes a retryable error', async () => {
  vi.spyOn(console, 'error').mockImplementation(noop);
  mocks.save.mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useSessionPins(), { wrapper });
  await waitFor(() => assert.equal(result.current?.ready, true));
  await act(async () => { await result.current!.setPinned('a', false); });
  assert.equal(result.current?.pinnedIds.has('a'), true);
  assert.equal(result.current?.hasError, true);
  assert.equal(result.current?.pendingSessionId, null);
  await act(async () => { await result.current!.refresh(); });
  assert.equal(result.current?.hasError, false);
});

test('a failed initial load shows a retry control even with no pinned sessions', async () => {
  vi.spyOn(console, 'error').mockImplementation(noop);
  mocks.load.mockRejectedValueOnce(new Error('offline'));
  render(<SessionPinsProvider projects={PROJECTS}><SidebarContent {...contentProps('projects')} /></SessionPinsProvider>);
  await waitFor(() => assert.ok(screen.queryByRole('alert')));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => assert.equal(Boolean(screen.queryByRole('alert')), false));
  assert.equal(isPinned('a'), true);
});

test('double taps serialize mutations and a focus refresh picks up another device\'s pins', async () => {
  const { result } = renderHook(() => useSessionPins(), { wrapper });
  await waitFor(() => assert.equal(result.current?.ready, true));
  const save = deferred<ReturnType<typeof response>>();
  mocks.save.mockReturnValueOnce(save.promise);
  let first!: Promise<void>;
  act(() => { first = result.current!.setPinned('a', false); void result.current!.setPinned('a', false); });
  assert.equal(mocks.save.mock.calls.length, 1);
  assert.equal(result.current?.pendingSessionId, 'a');
  await act(async () => { save.resolve(response([])); await first; });
  mocks.load.mockResolvedValue(response([B]));
  fireEvent(window, new Event('focus'));
  await waitFor(() => assert.deepEqual(result.current?.sessions, [B]));
});

test('Running does not reinsert ended off-page pins or include them in bulk selection', async () => {
  mocks.load.mockResolvedValue(response([B]));
  const runningProjects: Project[] = [{ ...PROJECTS[0], sessions: [PROJECTS[0].sessions![0]],
    sessionMeta: { total: 1, hasMore: false } }];
  const select = vi.fn();
  const props = contentProps('running');
  props.projectListProps = { ...props.projectListProps, filteredProjects: runningProjects,
    activeSessions: new Set(['a']), backgroundSessionIds: new Set(['a']),
    sessionSelection: { projectId: 'project-1', sessionIds: new Set() }, onSetSessionSelection: select };
  function PinReadiness() {
    return <span>{useSessionPins()?.ready ? 'pins ready' : 'pins loading'}</span>;
  }
  render(<SessionPinsProvider projects={PROJECTS}><PinReadiness /><SidebarContent {...props} /></SessionPinsProvider>);
  await screen.findByText('pins ready');
  assert.equal(Boolean(screen.queryByText('Title b')), false);
  assert.deepEqual([...screen.getByTestId('project-session-tree').querySelectorAll('[data-session-id]')]
    .map((row) => row.getAttribute('data-session-id')), ['a']);
  fireEvent.click(screen.getByRole('button', { name: 'sessions.selectAll' }));
  assert.deepEqual([...select.mock.calls[0][0].sessionIds], ['a']);
});

test('an off-page pinned child supplies ancestry without a loaded descendant and keeps loaded metadata authoritative', async () => {
  const projects: Project[] = [{ ...PROJECTS[0], sessions: [
    { id: 'newest', summary: 'Newest', __provider: 'codex' },
    { id: 'a', summary: 'Current parent title', __provider: 'codex' },
  ], sessionMeta: { total: 30, hasMore: true } }];
  const child = { ...B, forkedFromSessionId: 'a', forkAncestors: [
    { id: 'a', summary: 'Stale parent title', provider: 'codex' as const, forkedFromSessionId: null },
  ] };
  mocks.load.mockResolvedValue(response([child]));
  const props = contentProps('projects');
  props.projectListProps = { ...listProps, projects, filteredProjects: projects };
  render(<SessionPinsProvider projects={projects}><SidebarContent {...props} /></SessionPinsProvider>);
  await waitFor(() => assert.equal(isPinned('b'), true));
  const tree = screen.getByTestId('project-session-tree');
  assert.deepEqual([...tree.querySelectorAll('[data-session-id]')].map((row) => [
    row.getAttribute('data-session-id'), row.getAttribute('data-parent-session-id'), row.getAttribute('data-fork-depth'),
  ]), [['a', null, '0'], ['b', 'a', '1'], ['newest', null, '0']]);
  assert.ok(screen.getByText('Current parent title'));
  assert.equal(Boolean(screen.queryByText('Stale parent title')), false);
});


test('polls coalesce behind a slow initial read instead of starving pin readiness', async () => {
  vi.useFakeTimers();
  const read = deferred<ReturnType<typeof response>>();
  mocks.load.mockReturnValue(read.promise);
  const { result, unmount } = renderHook(() => useSessionPins(), { wrapper });
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    assert.equal(mocks.load.mock.calls.length, 1);
    await act(async () => { read.resolve(response([A])); });
    assert.equal(result.current?.ready, true);
    assert.deepEqual(result.current?.sessions, [A]);
  } finally { unmount(); vi.useRealTimers(); }
});

test('a timed-out save clears pending state and permits a subsequent explicit save', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(noop);
  mocks.save.mockImplementationOnce((_id, _pinned, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')), { once: true });
  }));
  const { result, unmount } = renderHook(() => useSessionPins(), { wrapper });
  try {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    assert.equal(result.current?.ready, true);
    let save!: Promise<void>;
    act(() => { save = result.current!.setPinned('a', false); });
    assert.equal(result.current?.pendingSessionId, 'a');
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); await save; });
    assert.equal(result.current?.pendingSessionId, null);
    assert.equal(result.current?.hasError, true);
    assert.equal(result.current?.pinnedIds.has('a'), true);
    await act(async () => { await result.current!.setPinned('a', false); });
    assert.equal(result.current?.hasError, false);
    assert.equal(result.current?.pinnedIds.has('a'), false);
    assert.equal(mocks.save.mock.calls.length, 2);
  } finally { unmount(); vi.useRealTimers(); }
});
