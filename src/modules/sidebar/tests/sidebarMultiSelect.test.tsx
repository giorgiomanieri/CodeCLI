import assert from 'node:assert/strict';

import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { test, vi } from 'vitest';

import type { Project, SessionWithProvider, SidebarProjectListProps } from '@/shared/types';

/**
 * Ctrl and Shift+click in the sidebar, as in a file list: Ctrl/Cmd ticks one
 * project or session, Shift the ones between the last ticked and the clicked
 * one. Ticked projects are added to favourites or removed from the list together.
 */

const toggleProjectStar = vi.fn();
const deleteProject = vi.fn();
const ok = (data: unknown = {}) => Promise.resolve({ ok: true, json: async () => data });

const socket = vi.hoisted(() => ({ subscribe: () => () => {} }));
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => socket }));
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => new Map() }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set() }));
vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => false }));
vi.mock('@/shared/api', () => ({
  api: {
    toggleProjectStar: (projectId: string) => toggleProjectStar(projectId),
    deleteProject: (projectId: string, hardDelete?: boolean) => deleteProject(projectId, hardDelete),
    archivedProjects: () => ok({ data: { projects: [] } }),
    getArchivedSessions: () => ok({ data: { sessions: [] } }),
    recentConversations: () => ok({ data: [] }),
    migrateLegacyProjectStars: () => ok(),
  },
}));

const { useSidebarController } = await import('@/modules/sidebar/hooks/useSidebarController');
const { default: SidebarSessionItem } = await import('@/modules/sidebar/SidebarSessionItem');

const noop = () => {};
const t = ((key: string) => key) as unknown as SidebarProjectListProps['t'];
const project = (id: string, isStarred = false) =>
  ({ projectId: id, name: id, displayName: id, fullPath: `/${id}`, sessions: [], isStarred }) as unknown as Project;
const PROJECTS = [project('a', true), project('b'), project('c'), project('d')];
const ORDER = PROJECTS.map((item) => item.projectId);

const renderController = (onProjectDelete = noop) =>
  renderHook(() => useSidebarController({
    projects: PROJECTS, selectedProject: null, selectedSession: null,
    activeSessions: new Set(), backgroundSessionIds: new Set(), isLoading: false, isMobile: false, t,
    onRefresh: noop, onProjectSelect: noop, onSessionSelect: noop, onSessionDelete: noop,
    onLoadMoreSessions: noop, onProjectDelete, setCurrentProject: noop, setSidebarVisible: noop, sidebarVisible: true,
  }));

test('Ctrl+click ticks projects one by one and Shift+click the ones in between', () => {
  const { result } = renderController();
  act(() => result.current.toggleProjectSelected('b'));
  act(() => result.current.toggleProjectSelected('d'));
  assert.deepEqual([...result.current.selectedProjectIds], ['b', 'd']);

  act(() => result.current.toggleProjectSelected('d'));
  assert.deepEqual([...result.current.selectedProjectIds], ['b']);

  // The range starts from the project ticked last, whichever way it is clicked.
  act(() => result.current.toggleProjectSelected('c'));
  act(() => result.current.selectProjectRange('a', ORDER));
  assert.deepEqual([...result.current.selectedProjectIds], ['a', 'b', 'c']);

  act(() => result.current.cancelProjectSelection());
  assert.equal(result.current.selectedProjectIds.size, 0);
});

test('the ticked projects go to favourites together, and come out together once all are in', async () => {
  toggleProjectStar.mockReset();
  toggleProjectStar.mockImplementation(() => ok({ isStarred: true }));
  const { result } = renderController();
  act(() => result.current.toggleProjectSelected('a'));
  act(() => result.current.selectProjectRange('c', ORDER));

  act(() => result.current.starSelectedProjects());
  // 'a' is already a favourite: only the others change.
  assert.deepEqual(toggleProjectStar.mock.calls, [['b'], ['c']]);

  await waitFor(() => assert.ok(['a', 'b', 'c'].every(result.current.isProjectStarred)));
  toggleProjectStar.mockClear();
  act(() => result.current.starSelectedProjects());
  assert.deepEqual(toggleProjectStar.mock.calls, [['a'], ['b'], ['c']]);
});

test('removing the ticked projects asks once, then archives each of them', async () => {
  deleteProject.mockReset();
  deleteProject.mockImplementation(() => ok());
  const onProjectDelete = vi.fn();
  const { result } = renderController(onProjectDelete);
  act(() => result.current.toggleProjectSelected('b'));
  act(() => result.current.toggleProjectSelected('d'));

  act(() => result.current.requestSelectedProjectsRemoval());
  assert.equal(result.current.pendingDeletion?.kind, 'projects');
  assert.equal(deleteProject.mock.calls.length, 0);

  await act(async () => { await result.current.confirmRemoveProjects(); });
  assert.deepEqual(deleteProject.mock.calls, [['b', false], ['d', false]]);
  assert.deepEqual(onProjectDelete.mock.calls, [['b'], ['d']]);
  assert.equal(result.current.selectedProjectIds.size, 0);
  assert.equal(result.current.pendingDeletion, null);
});

test('Shift+click on a session ticks the rows from the last one ticked', () => {
  const { result } = renderController();
  const rows = ['s1', 's2', 's3', 's4'];
  act(() => result.current.toggleSessionSelected('p', 's3'));
  act(() => result.current.selectSessionRange('p', 's1', rows));
  assert.deepEqual([...(result.current.sessionSelection?.sessionIds ?? [])], ['s1', 's2', 's3']);
});

const session = { id: 'session-1', summary: 'Fix login', __provider: 'claude' } as unknown as SessionWithProvider;
const renderRow = (isProcessing = false) => {
  const onSessionSelect = vi.fn();
  const onToggleSessionSelected = vi.fn();
  const onSelectSessionRange = vi.fn();
  const view = render(React.createElement(SidebarSessionItem, {
    project: PROJECTS[0], session, selectedSession: null, isProcessing, hasBackgroundWork: false,
    needsAttention: false, currentTime: new Date('2026-10-29T11:00:00Z'), isEditing: false, renameDraft: '',
    onRenameDraftChange: noop, onStartEditingSession: noop, onCancelEditingSession: noop, onSaveEditingSession: noop,
    onProjectSelect: noop, onSessionSelect, onArchiveSession: noop, onDeleteSession: noop,
    isSelecting: false, isChecked: false, onToggleSessionSelected, onSelectSessionRange, t,
  }));
  return { title: view.getByText('Fix login'), onSessionSelect, onToggleSessionSelected, onSelectSessionRange };
};

test('on a session row Ctrl or Cmd+click ticks it and Shift+click ticks up to it, without opening it', () => {
  const row = renderRow();
  fireEvent.click(row.title, { ctrlKey: true });
  fireEvent.click(row.title, { metaKey: true });
  fireEvent.click(row.title, { shiftKey: true });
  assert.deepEqual(row.onToggleSessionSelected.mock.calls, [['a', 'session-1'], ['a', 'session-1']]);
  assert.deepEqual(row.onSelectSessionRange.mock.calls, [['a', 'session-1']]);
  assert.equal(row.onSessionSelect.mock.calls.length, 0);

  fireEvent.click(row.title);
  assert.equal(row.onSessionSelect.mock.calls.length, 1);
});

test('a running session is never ticked by a modified click', () => {
  const row = renderRow(true);
  fireEvent.click(row.title, { ctrlKey: true });
  fireEvent.click(row.title, { shiftKey: true });
  assert.equal(row.onToggleSessionSelected.mock.calls.length + row.onSelectSessionRange.mock.calls.length, 0);
});
