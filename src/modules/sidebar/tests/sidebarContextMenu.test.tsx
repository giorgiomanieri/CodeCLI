import assert from 'node:assert/strict';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { TFunction } from 'i18next';
import { afterEach, beforeEach, test, vi } from 'vitest';

import itSidebar from '@/modules/i18n/locales/it/sidebar.json';
import { SessionPinsProvider } from '@/modules/sidebar/SessionPinsProvider';
import SidebarProjectItem from '@/modules/sidebar/SidebarProjectItem';
import SidebarProjectSessions from '@/modules/sidebar/SidebarProjectSessions';
import type * as SharedApi from '@/shared/api';
import type * as SharedUtils from '@/shared/utils';
import { ParentSessionNavigationProvider, SubagentNavigationProvider } from '@/shared/context/SubagentNavigationContext';
import type { Project, SessionWithProvider } from '@/shared/types';

/** Right click, long press and the Menu key open the actions of a project, session or subagent row. */

const mocks = vi.hoisted(() => ({
  pinned: vi.fn(),
  setPinned: vi.fn(),
  sessionSubagents: vi.fn(),
  copy: vi.fn(),
  activity: new Map<string, unknown>(),
  subscribe: () => () => {},
}));

vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => false }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set(['claude']) }));
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => mocks.activity }));
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => ({ subscribe: mocks.subscribe }) }));
vi.mock('@/shared/utils', async (importActual) => ({
  ...(await importActual<typeof SharedUtils>()),
  copyTextToClipboard: mocks.copy,
}));
vi.mock('@/shared/api', async (importActual) => {
  const actual = await importActual<typeof SharedApi>();
  return {
    ...actual,
    api: {
      ...actual.api,
      pinnedSessions: mocks.pinned,
      setSessionPinned: mocks.setPinned,
      sessionSubagents: mocks.sessionSubagents,
    },
  };
});

const t = ((key: string, options?: string | Record<string, unknown>) => {
  const value = key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined),
    itSidebar,
  );
  if (typeof value === 'string') {
    return typeof options === 'object' ? value.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? '')) : value;
  }
  return typeof options === 'string' ? options : (options?.defaultValue as string | undefined) ?? key;
}) as TFunction;

const noop = () => {};
const project: Project = { projectId: 'project', displayName: 'Progetto', fullPath: '/workspace/progetto' };
const regia: SessionWithProvider = { id: 'regia', summary: 'Regia', __provider: 'claude', lastActivity: '2026-12-10T10:00:00Z' };

const sessionProps = (overrides: Partial<ComponentProps<typeof SidebarProjectSessions>> = {}): ComponentProps<typeof SidebarProjectSessions> => ({
  project, isExpanded: true, sessions: [regia], selectedSession: null, initialSessionsLoaded: true,
  hasMoreSessions: false, isLoadingMoreSessions: false,
  activeSessions: new Set(), backgroundSessionIds: new Set(), attentionSessionIds: new Set(),
  currentTime: new Date('2026-12-14T00:00:00Z'), sessionRenameId: null, sessionRenameDraft: '',
  onRenameDraftChange: noop, onStartEditingSession: noop, onCancelEditingSession: noop,
  onSaveEditingSession: noop, onProjectSelect: noop, onSessionSelect: noop, onArchiveSession: noop, onDeleteSession: noop,
  onForkSession: noop, onLoadMoreSessions: noop, selectedSessionIds: null,
  onSetSessionSelection: noop, onToggleSessionSelected: noop, onCancelSessionSelection: noop,
  onDeleteSelectedSessions: noop, onSelectSessionRange: noop, t, ...overrides,
});

const renderSessions = (overrides: Partial<ComponentProps<typeof SidebarProjectSessions>> = {}) =>
  render(
    <SessionPinsProvider projects={[project]}>
      <SidebarProjectSessions {...sessionProps(overrides)} />
    </SessionPinsProvider>,
  );

const sessionRow = () => screen.getByText('Regia');
const menuItems = () => screen.queryAllByRole('menuitem').map((item) => item.textContent);
const choose = async (name: string) => {
  fireEvent.contextMenu(sessionRow());
  await waitFor(() => assert.equal((screen.getByRole('menuitem', { name }) as HTMLButtonElement).disabled, false));
  fireEvent.click(screen.getByRole('menuitem', { name }));
};

beforeEach(() => {
  mocks.pinned.mockReset().mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.setPinned.mockReset().mockResolvedValue({ ok: true, json: async () => ({ data: { sessions: [] } }) });
  mocks.sessionSubagents.mockReset().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { subagents: [] } }) });
  mocks.activity = new Map();
  mocks.copy.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

test('a right click on a session opens a menu with Rinomina and Fissa, and the browser menu stays away', async () => {
  renderSessions();
  const notPrevented = fireEvent.contextMenu(sessionRow());
  assert.equal(notPrevented, false, 'the native menu is suppressed');
  await screen.findByRole('menu', { name: 'Azioni della sessione' });
  const items = menuItems();
  assert.ok(items.includes('Rinomina'));
  assert.ok(items.includes('Fissa'));
  assert.ok(items.includes('Elimina'));
});

test('Fissa pins the session and leaves a star on its row, Rimuovi takes it away', async () => {
  const pinned = [{ sessionId: 'regia', provider: 'claude', projectId: 'project', projectDisplayName: 'Progetto', sessionTitle: 'Regia', createdAt: null, lastActivity: null }];
  mocks.setPinned.mockResolvedValueOnce({ ok: true, json: async () => ({ data: { sessions: pinned } }) });
  renderSessions();
  assert.equal(Boolean(document.querySelector('[data-session-pinned]')), false);
  await choose('Fissa');
  await waitFor(() => assert.ok(document.querySelector('[data-session-pinned]')));
  assert.equal(Boolean(screen.queryByRole('menu')), false, 'choosing an entry closes the menu');
  await choose(itSidebar.contextMenu.unpin);
  await waitFor(() => assert.equal(Boolean(document.querySelector('[data-session-pinned]')), false));
  assert.deepEqual(mocks.setPinned.mock.calls.map(([id, isPinned]) => [id, isPinned]), [['regia', true], ['regia', false]]);
});

test('Rinomina and Elimina call the row actions', async () => {
  const onStartEditingSession = vi.fn();
  const onDeleteSession = vi.fn();
  renderSessions({ onStartEditingSession, onDeleteSession });

  fireEvent.contextMenu(sessionRow());
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Rinomina' }));
  assert.deepEqual(onStartEditingSession.mock.calls, [['project', 'regia', 'Regia']]);

  fireEvent.contextMenu(sessionRow());
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Elimina' }));
  assert.deepEqual(onDeleteSession.mock.calls, [['regia', 'Regia']]);
});

test('the menu has every action of the row, and the rows have no other menu', async () => {
  const onArchiveSession = vi.fn();
  const onForkSession = vi.fn();
  renderSessions({ onArchiveSession, onForkSession });
  assert.equal(screen.queryAllByRole('button').some((button) => button.hasAttribute('aria-haspopup')), false);

  fireEvent.contextMenu(sessionRow());
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archivia sessione' }));
  assert.deepEqual(onArchiveSession.mock.calls, [['regia']]);

  fireEvent.contextMenu(sessionRow());
  assert.ok(screen.getByRole('menuitem', { name: new RegExp(itSidebar.sessions.newNestedSession) }));
  fireEvent.click(await screen.findByRole('menuitem', { name: /Duplica sessione/ }));
  assert.equal(onForkSession.mock.calls[0][0].id, 'regia');
});

test('a running session can be neither archived, duplicated nor deleted', async () => {
  renderSessions({ activeSessions: new Set(['regia']) });
  fireEvent.contextMenu(sessionRow());
  await screen.findByRole('menu');
  const items = menuItems().join('|');
  assert.ok(!/Archivia|Duplica|Elimina/.test(items), items);
});

test('Escape, a click outside and a scroll close the menu', async () => {
  renderSessions();
  for (const close of [
    () => fireEvent.keyDown(document, { key: 'Escape' }),
    () => fireEvent.mouseDown(document.body),
    () => fireEvent.scroll(window),
  ]) {
    fireEvent.contextMenu(sessionRow());
    await screen.findByRole('menu');
    close();
    await waitFor(() => assert.equal(screen.queryByRole('menu'), null));
  }
});

test('the Menu key and Shift+F10 open the menu from the keyboard', async () => {
  renderSessions();
  fireEvent.keyDown(sessionRow(), { key: 'ContextMenu' });
  await screen.findByRole('menu');
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => assert.equal(screen.queryByRole('menu'), null));

  fireEvent.keyDown(sessionRow(), { key: 'F10', shiftKey: true });
  await screen.findByRole('menu');
});

test('a long press on touch opens the menu; a short tap or a scroll does not', () => {
  vi.useFakeTimers();
  renderSessions();
  const touch = { clientX: 40, clientY: 60 };

  fireEvent.touchStart(sessionRow(), { touches: [touch] });
  act(() => { vi.advanceTimersByTime(300); });
  fireEvent.touchEnd(sessionRow());
  act(() => { vi.advanceTimersByTime(300); });
  assert.equal(screen.queryByRole('menu'), null, 'released before 500 ms');

  fireEvent.touchStart(sessionRow(), { touches: [touch] });
  fireEvent.touchMove(sessionRow(), { touches: [{ clientX: 40, clientY: 120 }] });
  act(() => { vi.advanceTimersByTime(600); });
  assert.equal(screen.queryByRole('menu'), null, 'the finger moved: it is scrolling');

  fireEvent.touchStart(sessionRow(), { touches: [touch] });
  act(() => { vi.advanceTimersByTime(500); });
  assert.ok(screen.getByRole('menu'));
});

test('a right click on a subagent offers Vai alla sessione madre, which opens the parent session', async () => {
  mocks.activity = new Map([['regia', { activity: 'thinking', since: 0 }]]);
  mocks.sessionSubagents.mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      data: { subagents: [{ agentId: 'a1', description: 'Esploratore', subagentType: 'Explore', startedAt: null, lastActivityAt: new Date().toISOString(), messageCount: 2, isRunning: true }] },
    }),
  });
  const openParent = vi.fn();
  const openSubagent = vi.fn();
  render(
    <SubagentNavigationProvider value={openSubagent}>
      <ParentSessionNavigationProvider value={openParent}>
        <SessionPinsProvider projects={[project]}>
          <SidebarProjectSessions {...sessionProps()} />
        </SessionPinsProvider>
      </ParentSessionNavigationProvider>
    </SubagentNavigationProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: /Subagenti|subagents/ }));
  const row = await screen.findByText('Esploratore');

  fireEvent.contextMenu(row);
  await screen.findByRole('menu', { name: 'Azioni del subagente' });
  assert.deepEqual(menuItems(), ['Apri', 'Copia ID agente', 'Vai alla sessione madre']);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Vai alla sessione madre' }));
  assert.deepEqual(openParent.mock.calls, [['regia']]);

  fireEvent.contextMenu(row);
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Copia ID agente' }));
  assert.deepEqual(mocks.copy.mock.calls, [['a1']]);
  assert.equal(openSubagent.mock.calls.length, 0);
});

test('a right click on a project offers its actions through the existing handlers', async () => {
  const onNewSession = vi.fn();
  const onProjectSelect = vi.fn();
  const onDeleteProject = vi.fn();
  const onStartEditingProject = vi.fn();
  const onSetSessionSelection = vi.fn();
  const { container } = render(
    <SessionPinsProvider projects={[project]}>
      <SidebarProjectItem
        {...sessionProps({ onProjectSelect, onSetSessionSelection })}
        isProjectChecked={false}
        onToggleProjectSelected={noop}
        onSelectProjectRange={noop}
        onCancelProjectSelection={noop}
        onNewSession={onNewSession}
        project={project}
        selectedProject={null}
        isExpanded={false}
        isDeleting={false}
        isStarred={false}
        isEditing={false}
        renameDraft=""
        sessions={[regia]}
        onToggleProject={noop}
        onToggleStarProject={noop}
        onStartEditingProject={onStartEditingProject}
        onCancelEditingProject={noop}
        onSaveProjectName={noop}
        onDeleteProject={onDeleteProject}
        activeSessions={new Set()}
        sessionRenameId={null}
        sessionRenameDraft=""
      />
    </SessionPinsProvider>,
  );
  assert.ok(container);

  fireEvent.contextMenu(screen.getByText('Progetto'));
  await screen.findByRole('menu', { name: 'Azioni del progetto' });
  assert.deepEqual(menuItems(), ['Nuova sessione', 'Apri', 'Aggiungi ai preferiti', 'Seleziona', 'Copia percorso', 'Rinomina', 'Rimuovi dalla lista']);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Nuova sessione' }));
  assert.deepEqual(onNewSession.mock.calls, [[project]]);

  fireEvent.contextMenu(screen.getByText('Progetto'));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Seleziona' }));
  assert.deepEqual(onSetSessionSelection.mock.calls, [[{ projectId: 'project', sessionIds: new Set() }]]);

  fireEvent.contextMenu(screen.getByText('Progetto'));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Copia percorso' }));
  assert.deepEqual(mocks.copy.mock.calls, [['/workspace/progetto']]);

  fireEvent.contextMenu(screen.getByText('Progetto'));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Rimuovi dalla lista' }));
  assert.deepEqual(onDeleteProject.mock.calls, [[project]]);
});
