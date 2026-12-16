import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { TFunction } from 'i18next';
import { beforeEach, test, vi } from 'vitest';

import itSidebar from '@/modules/i18n/locales/it/sidebar.json';
import SidebarProjectSessions from '@/modules/sidebar/SidebarProjectSessions';
import { buildProjectSessionTree } from '@/modules/sidebar/utils/projectSessionTree';
import { takeNewSidebarOrder } from '@/modules/sidebar/utils/sidebarOrder';
import type { SessionWithProvider } from '@/shared/types';

const socket = vi.hoisted(() => ({ subscribe: () => () => {} }));
// The rows follow their subagents over the websocket, which is not under test here.
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => socket }));
// The sidebar reads every session's activity; the websocket behind it is not under test here.
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => new Map() }));
vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => false }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set(['claude']) }));
vi.mock('@/modules/sidebar/SessionOptions', () => ({ default: () => null }));

// Resolves keys against the Italian sidebar locale, with i18next-style plurals.
const t = ((key: string, options?: Record<string, unknown>) => {
  const lookup = (path: string) => path.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    itSidebar,
  );
  const count = typeof options?.count === 'number' ? options.count : undefined;
  const value = (count !== undefined ? lookup(`${key}_${count === 1 ? 'one' : 'other'}`) : undefined) ?? lookup(key);
  if (typeof value !== 'string') return key;
  return value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ''));
}) as TFunction;

const noop = () => {};
const regia: SessionWithProvider = { id: 'regia', summary: 'Regia', __provider: 'claude', lastActivity: '2026-12-10T10:00:00Z' };
const clima: SessionWithProvider = { id: 'clima', summary: 'Clima', __provider: 'claude', launchedBySessionId: 'regia', lastActivity: '2026-12-12T10:00:00Z' };
const vista: SessionWithProvider = { id: 'vista', summary: 'Vista', __provider: 'claude', launchedBySessionId: 'regia', lastActivity: '2026-12-13T10:00:00Z' };
const other: SessionWithProvider = { id: 'other', summary: 'Other', __provider: 'claude', lastActivity: '2026-12-11T10:00:00Z' };

const props = (overrides: Partial<ComponentProps<typeof SidebarProjectSessions>> = {}): ComponentProps<typeof SidebarProjectSessions> => ({
  project: { projectId: 'project', displayName: 'Project', fullPath: '/workspace/project' },
  isExpanded: true, sessions: [vista, clima, other, regia], selectedSession: null, initialSessionsLoaded: true,
  hasMoreSessions: false, isLoadingMoreSessions: false,
  activeSessions: new Set(), backgroundSessionIds: new Set(), attentionSessionIds: new Set(),
  currentTime: new Date('2026-12-14T00:00:00Z'), sessionRenameId: null, sessionRenameDraft: '',
  onRenameDraftChange: noop, onStartEditingSession: noop, onCancelEditingSession: noop,
  onSaveEditingSession: noop, onProjectSelect: noop, onSessionSelect: noop, onArchiveSession: noop, onDeleteSession: noop,
  onForkSession: noop, onLoadMoreSessions: noop, selectedSessionIds: null,
  onSetSessionSelection: noop, onToggleSessionSelected: noop, onCancelSessionSelection: noop,
  onDeleteSelectedSessions: noop, t, ...overrides,
});
const rowIds = (container: HTMLElement) => Array.from(container.querySelectorAll('[data-session-id]')).map((row) => row.getAttribute('data-session-id'));
const treeIds = (sessions: SessionWithProvider[]) => buildProjectSessionTree(sessions, 'project').map((row) => row.session.id);

beforeEach(() => {
  sessionStorage.clear();
  takeNewSidebarOrder();
});

const branchArrow = () => screen.getByRole('button', { name: /sotto Regia$/ });

test('launched sessions wait behind the arrow of their launcher', () => {
  const { container } = render(<SidebarProjectSessions {...props()} />);

  assert.deepEqual(rowIds(container), ['regia', 'other']);
  assert.equal(branchArrow().getAttribute('aria-expanded'), 'false');
});

test('opening the launcher shows the launched sessions right under it, indented and newest first', () => {
  const { container } = render(<SidebarProjectSessions {...props()} />);

  fireEvent.click(branchArrow());

  assert.deepEqual(rowIds(container), ['regia', 'vista', 'clima', 'other']);
  for (const id of ['vista', 'clima']) {
    const row = container.querySelector(`[data-session-id="${id}"]`)!;
    assert.equal(row.getAttribute('data-fork-depth'), '1');
    assert.equal(row.getAttribute('data-launched-by'), 'regia');
  }
  assert.equal(branchArrow().getAttribute('aria-expanded'), 'true');
});

test('a filter that chose the rows shows them all', () => {
  const { container } = render(<SidebarProjectSessions {...props({ isFiltered: true })} />);
  assert.deepEqual(rowIds(container), ['regia', 'vista', 'clima', 'other']);
});

test('the branch stays open for the browser session once opened', () => {
  const first = render(<SidebarProjectSessions {...props()} />);
  fireEvent.click(branchArrow());
  first.unmount();

  const { container } = render(<SidebarProjectSessions {...props()} />);
  assert.deepEqual(rowIds(container), ['regia', 'vista', 'clima', 'other']);
});

test('a launched session whose launcher is missing or archived stays top level', () => {
  assert.deepEqual(treeIds([vista, clima, other]), ['vista', 'clima', 'other']);
  assert.deepEqual(treeIds([vista, clima, other, { ...regia, isArchived: true }]).filter((id) => id !== 'regia'), ['vista', 'clima', 'other']);
  const rows = buildProjectSessionTree([vista, clima, other], 'project');
  assert.ok(rows.every((row) => row.depth === 0 && row.launchedBy === null));
});

test('a fork that is also launched stays under its fork source', () => {
  const forked: SessionWithProvider = { ...clima, forkedFromSessionId: 'other' };
  const rows = buildProjectSessionTree([vista, forked, other, regia], 'project');
  const row = rows.find((entry) => entry.session.id === 'clima')!;

  assert.equal(row.parentId, 'other');
  assert.equal(row.launchedBy, null);
  assert.equal(rows.find((entry) => entry.session.id === 'regia')?.launchedCount, 1);
});

test('launched children are ordered by most recent activity', () => {
  const older: SessionWithProvider = { ...vista, lastActivity: '2026-12-01T10:00:00Z' };
  const rows = buildProjectSessionTree([clima, regia, older], 'project');

  assert.deepEqual(rows.map((row) => row.session.id), ['regia', 'clima', 'vista']);
  assert.deepEqual(rows.filter((row) => row.launchedBy === 'regia').map((row) => row.session.id), ['clima', 'vista']);
});

test('selecting a launched session opens its group', () => {
  const { container } = render(<SidebarProjectSessions {...props({ selectedSession: clima })} />);

  assert.deepEqual(rowIds(container), ['regia', 'vista', 'clima', 'other']);
});
