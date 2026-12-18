import { useCallback, useEffect, useMemo, useRef } from 'react';
import { FolderMinus, Star, X } from 'lucide-react';

import type { Project, SidebarProjectListProps } from '@/shared/types';
import { getPageTitle } from '@/shared/utils';
import { Button } from '@/shared/ui';
import SidebarProjectItem from '@/modules/sidebar/SidebarProjectItem';
import SidebarProjectsState from '@/modules/sidebar/SidebarProjectsState';
import { useSessionPins } from '@/modules/sidebar/hooks/useSessionPins';

/** Rendered by SidebarContent to list the filtered projects, delegating each row to SidebarProjectItem. */
export default function SidebarProjectList({
  isFiltered = false,
  isPinnedOnly = false,
  emptyMessage,
  projects,
  filteredProjects: searchedProjects,
  selectedProject,
  selectedSession,
  isLoading,
  loadingProgress,
  isProjectExpanded,
  activeRename,
  initialSessionsLoaded,
  currentTime,
  deletingProjects,
  getProjectSessions,
  onLoadMoreSessions,
  loadingMoreProjects,
  activeSessions,
  backgroundSessionIds,
  attentionSessionIds,
  isProjectStarred,
  onRenameDraftChange,
  onToggleProject,
  onProjectSelect,
  onToggleStarProject,
  onStartEditingProject,
  onCancelEditingProject,
  onSaveProjectName,
  onDeleteProject,
  onSessionSelect,
  onArchiveSession,
  onDeleteSession,
  onForkSession,
  onNewSession,
  onStartEditingSession,
  onCancelEditingSession,
  onSaveEditingSession,
  sessionSelection,
  onSetSessionSelection,
  onToggleSessionSelected,
  onCancelSessionSelection,
  onDeleteSelectedSessions,
  onSelectSessionRange,
  selectedProjectIds,
  onToggleProjectSelected,
  onSelectProjectRange,
  onCancelProjectSelection,
  onStarSelectedProjects,
  onRemoveSelectedProjects,
  t,
}: SidebarProjectListProps) {
  const pins = useSessionPins();
  const pinnedSessions = pins?.sessions;
  // The pins are known here and not where the search runs: they come from the provider around the sidebar.
  // A pin beyond the loaded pages is listed too, unless a search is choosing the rows.
  const filteredProjects = useMemo(() => {
    if (!isPinnedOnly) return searchedProjects;
    return searchedProjects.flatMap((project): Project[] => {
      const projectPins = (pinnedSessions ?? []).filter((pin) => pin.projectId === project.projectId);
      const pinnedIds = new Set(projectPins.map((pin) => pin.sessionId));
      const sessions = (project.sessions ?? []).filter((session) => pinnedIds.has(session.id));
      // Whole unless the search already reduced it to the matching titles.
      const isWhole = projects.find((candidate) => candidate.projectId === project.projectId)?.sessions === project.sessions;
      const listed = isWhole
        ? [
          ...sessions,
          ...projectPins.filter((pin) => !sessions.some((session) => session.id === pin.sessionId)).map((pin) => ({
            id: pin.sessionId,
            summary: pin.sessionTitle,
            provider: pin.provider,
            createdAt: pin.createdAt ?? undefined,
            lastActivity: pin.lastActivity ?? undefined,
          })),
        ]
        : sessions;
      return listed.length > 0
        ? [{ ...project, sessions: listed, sessionMeta: { ...project.sessionMeta, total: listed.length, hasMore: false } }]
        : [];
    });
  }, [isPinnedOnly, pinnedSessions, projects, searchedProjects]);
  // Read when a Shift+click lands, so the rows keep one callback while the list changes.
  const projectOrderRef = useRef<string[]>([]);
  useEffect(() => {
    projectOrderRef.current = filteredProjects.map((project) => project.projectId);
  }, [filteredProjects]);
  const selectProjectRange = useCallback(
    (projectId: string) => onSelectProjectRange(projectId, projectOrderRef.current),
    [onSelectProjectRange],
  );
  const selectedProjectCount = selectedProjectIds.size;
  const areSelectedStarred = selectedProjectCount > 0 && [...selectedProjectIds].every(isProjectStarred);
  const pageTitle = getPageTitle(selectedProject, selectedSession);
  const state = (
    <SidebarProjectsState
      isLoading={isLoading}
      loadingProgress={loadingProgress}
      projectsCount={projects.length}
      filteredProjectsCount={filteredProjects.length}
      emptyMessage={emptyMessage}
      t={t}
    />
  );

  useEffect(() => {
    document.title = pageTitle;
  }, [pageTitle]);

  const showProjects = !isLoading && projects.length > 0 && filteredProjects.length > 0;

  return (
      <div className="pb-safe-area-inset-bottom">
        {selectedProjectCount > 0 && (
          <div className="sticky top-0 z-30 mb-1 space-y-1 rounded-md border border-primary/30 bg-background p-1.5 shadow-sm">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate px-1 text-xs font-medium text-foreground">
                {t('projectSelection.count', { count: selectedProjectCount })}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 flex-shrink-0 p-0 text-muted-foreground hover:text-foreground"
                onClick={onCancelProjectSelection}
                title={t('actions.cancel')}
                aria-label={t('actions.cancel')}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button variant="outline" size="sm" className="h-7 flex-1 gap-1.5 px-2 text-xs" onClick={onStarSelectedProjects}>
                <Star className={areSelectedStarred ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5 fill-current text-amber-500'} />
                {areSelectedStarred ? t('contextMenu.unfavorite') : t('contextMenu.favorite')}
              </Button>
              <Button variant="outline" size="sm" className="h-7 flex-1 gap-1.5 px-2 text-xs" onClick={onRemoveSelectedProjects}>
                <FolderMinus className="h-3.5 w-3.5" />
                {t('contextMenu.removeFromList')}
              </Button>
            </div>
          </div>
        )}
        {!showProjects
          ? state
          : filteredProjects.map((project) => {
              // Both renames are resolved here rather than inside the row, so
              // every other row is handed the same scalars on each keystroke and
              // its memo boundary holds.
              const renamingProject =
                activeRename?.target === 'project' && activeRename.id === project.projectId
                  ? activeRename
                  : null;
              const renamingSession =
                activeRename?.target === 'session' && activeRename.projectId === project.projectId
                  ? activeRename
                  : null;
              // Resolved here for the same reason as the renames: only the
              // project in selection mode sees a set, every other row keeps
              // being handed the same `null` and its memo holds.
              const selectedSessionIds =
                sessionSelection?.projectId === project.projectId ? sessionSelection.sessionIds : null;

              // React key + per-project state lookups all use the DB `projectId`
              // so they remain stable across renames and session changes.
              return (
              <SidebarProjectItem
                key={project.projectId}
                project={project}
                selectedProject={selectedProject}
                selectedSession={selectedSession}
                isExpanded={isProjectExpanded(project.projectId)}
                isDeleting={deletingProjects.has(project.projectId)}
                isStarred={isProjectStarred(project.projectId)}
                isEditing={renamingProject !== null}
                renameDraft={renamingProject?.draft ?? ''}
                isFiltered={isFiltered}
                sessions={getProjectSessions(project)}
                initialSessionsLoaded={initialSessionsLoaded.has(project.projectId)}
                isLoadingMoreSessions={loadingMoreProjects.has(project.projectId)}
                currentTime={currentTime}
                sessionRenameId={renamingSession?.id ?? null}
                sessionRenameDraft={renamingSession?.draft ?? ''}
                onRenameDraftChange={onRenameDraftChange}
                onToggleProject={onToggleProject}
                onProjectSelect={onProjectSelect}
                onToggleStarProject={onToggleStarProject}
                onStartEditingProject={onStartEditingProject}
                onCancelEditingProject={onCancelEditingProject}
                onSaveProjectName={onSaveProjectName}
                onDeleteProject={onDeleteProject}
                onSessionSelect={onSessionSelect}
                onArchiveSession={onArchiveSession}
                onDeleteSession={onDeleteSession}
                onForkSession={onForkSession}
                onLoadMoreSessions={onLoadMoreSessions}
                activeSessions={activeSessions}
                backgroundSessionIds={backgroundSessionIds}
                attentionSessionIds={attentionSessionIds}
                onNewSession={onNewSession}
                onStartEditingSession={onStartEditingSession}
                onCancelEditingSession={onCancelEditingSession}
                onSaveEditingSession={onSaveEditingSession}
                selectedSessionIds={selectedSessionIds}
                onSetSessionSelection={onSetSessionSelection}
                onToggleSessionSelected={onToggleSessionSelected}
                onCancelSessionSelection={onCancelSessionSelection}
                onDeleteSelectedSessions={onDeleteSelectedSessions}
                onSelectSessionRange={onSelectSessionRange}
                isProjectChecked={selectedProjectIds.has(project.projectId)}
                onToggleProjectSelected={onToggleProjectSelected}
                onSelectProjectRange={selectProjectRange}
                onCancelProjectSelection={onCancelProjectSelection}
                t={t}
              />
            );
          })}
    </div>
  );
}
