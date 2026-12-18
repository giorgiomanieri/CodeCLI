import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import React, { useState } from 'react';
import { beforeEach, test, vi } from 'vitest';

import type { Project, ProjectSession, SidebarProjectListProps } from '@/shared/types';

/**
 * With a chat of one project open, a click on another project that is closed
 * opens it at once. It used to only select it, so a second click was needed.
 */

const socket = vi.hoisted(() => ({ subscribe: () => () => {} }));
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => socket }));
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => new Map() }));
vi.mock('@/shared/hooks/useProviderCapabilities', () => ({ useSessionForkingProviders: () => new Set() }));
vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => false }));
const ok = (data: unknown = {}) => Promise.resolve({ ok: true, json: async () => data });
vi.mock('@/shared/api', () => ({
  api: {
    archivedProjects: () => ok({ data: { projects: [] } }),
    getArchivedSessions: () => ok({ data: { sessions: [] } }),
    recentConversations: () => ok({ data: [] }),
    migrateLegacyProjectStars: () => ok(),
  },
}));

const { useSidebarController } = await import('@/modules/sidebar/hooks/useSidebarController');
const { default: SidebarProjectList } = await import('@/modules/sidebar/SidebarProjectList');

const noop = () => {};
const t = ((key: string) => key) as unknown as SidebarProjectListProps['t'];
const project = (id: string): Project => ({
  projectId: id, name: id, displayName: `Progetto ${id}`, fullPath: `/${id}`,
  sessions: [{ id: `${id}-1`, summary: `Sessione ${id}`, lastActivity: '2026-12-18T10:00:00Z', __provider: 'claude' }],
  sessionMeta: { total: 1, hasMore: false },
}) as unknown as Project;
const PROJECTS = [project('a'), project('b')];

function Harness({ keepProjectsExpanded }: { keepProjectsExpanded: boolean }) {
  const [selectedProject, setSelectedProject] = useState<Project | null>(PROJECTS[0]);
  const [selectedSession, setSelectedSession] = useState<ProjectSession | null>({ id: 'a-1' } as ProjectSession);
  const c = useSidebarController({
    projects: PROJECTS, selectedProject, selectedSession,
    activeSessions: new Set(), backgroundSessionIds: new Set(), isLoading: false, isMobile: false, t,
    onRefresh: noop,
    onProjectSelect: (next) => { setSelectedProject(next); setSelectedSession(null); },
    onSessionSelect: noop, onSessionDelete: noop, onLoadMoreSessions: noop, onProjectDelete: noop,
    setCurrentProject: noop, setSidebarVisible: noop, sidebarVisible: true, keepProjectsExpanded,
  });
  return (
    <SidebarProjectList
      projects={PROJECTS} filteredProjects={c.filteredProjects} selectedProject={selectedProject} selectedSession={selectedSession}
      isLoading={false} loadingProgress={null} isProjectExpanded={c.isProjectExpanded} activeRename={null}
      initialSessionsLoaded={new Set(['a', 'b'])} currentTime={new Date('2026-12-18T12:00:00Z')} deletingProjects={new Set()}
      getProjectSessions={c.getProjectSessions} onLoadMoreSessions={noop} loadingMoreProjects={new Set()}
      activeSessions={new Set()} backgroundSessionIds={new Set()} attentionSessionIds={new Set()}
      isProjectStarred={() => false} onRenameDraftChange={noop} onToggleProject={c.toggleProject} onProjectSelect={c.handleProjectSelect}
      onToggleStarProject={noop} onStartEditingProject={noop} onCancelEditingProject={noop} onSaveProjectName={noop}
      onDeleteProject={noop} onSessionSelect={noop} onArchiveSession={noop} onDeleteSession={noop} onNewSession={noop}
      onStartEditingSession={noop} onCancelEditingSession={noop} onSaveEditingSession={noop}
      sessionSelection={null} onSetSessionSelection={noop} onToggleSessionSelected={noop} onCancelSessionSelection={noop}
      onDeleteSelectedSessions={noop} onSelectSessionRange={noop} selectedProjectIds={c.selectedProjectIds}
      onToggleProjectSelected={noop} onSelectProjectRange={noop} onCancelProjectSelection={c.cancelProjectSelection}
      onStarSelectedProjects={noop} onRemoveSelectedProjects={noop} t={t}
    />
  );
}

const header = (name: string) => screen.getByText(name).closest('button') as HTMLButtonElement;
const arrow = (name: string) => header(name).previousElementSibling as HTMLButtonElement;

beforeEach(() => localStorage.clear());

test('with a session of another project open, the arrow opens and closes a project at the first click and leaves the chat alone', () => {
  render(<Harness keepProjectsExpanded={false} />);
  assert.equal(arrow('Progetto b').hasAttribute('data-project-toggle'), true);

  fireEvent.click(arrow('Progetto b'));
  assert.equal(arrow('Progetto b').getAttribute('aria-expanded'), 'true');
  fireEvent.click(arrow('Progetto b'));
  assert.equal(arrow('Progetto b').getAttribute('aria-expanded'), 'false');
  // Still in the chat of A: the arrow does not select B.
  assert.ok(screen.getByText('Sessione a').closest('[class*="bg-primary"]'));
});

for (const keepProjectsExpanded of [false, true]) {
  test(`one click opens a closed project while a chat of another is open (remember open: ${keepProjectsExpanded})`, () => {
    render(<Harness keepProjectsExpanded={keepProjectsExpanded} />);
    // Open B, then close it again, as someone who looked at it earlier.
    fireEvent.click(header('Progetto b'));
    fireEvent.click(header('Progetto b'));
    assert.equal(header('Progetto b').getAttribute('aria-expanded'), 'false');
    // Back into a chat of A.
    fireEvent.click(header('Progetto a'));
    assert.equal(header('Progetto b').getAttribute('aria-expanded'), 'false');

    fireEvent.click(header('Progetto b'));
    assert.equal(header('Progetto b').getAttribute('aria-expanded'), 'true');
  });
}
