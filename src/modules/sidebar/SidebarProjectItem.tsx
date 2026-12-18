import { memo, useEffect, useRef, useState } from 'react';
import { Check, CheckSquare, ChevronDown, ChevronRight, Copy, Edit3, FolderMinus, MoreHorizontal, Plus, Star, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { ActionMenu } from '@/shared/ui';
import ContextMenu, { type ContextMenuItem } from '@/shared/components/ContextMenu';
import { copyTextToClipboard, cn } from '@/shared/utils';
import type { LLMProvider, Project, ProjectSession, SessionWithProvider, SidebarSessionSelection } from '@/shared/types';
import { formatDateTime, getProjectLastActivity } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import ProjectStatusDot from '@/modules/sidebar/ProjectStatusDot';
import MoveSessionDialog from '@/modules/sidebar/MoveSessionDialog';
import SidebarProjectSessions from '@/modules/sidebar/SidebarProjectSessions';
import { getDroppableSession, type DraggedSession } from '@/modules/sidebar/utils/sessionDrag';
import { useCompactSidebar } from '@/modules/sidebar/hooks/useCompactSidebar';

type SidebarProjectItemProps = {
  project: Project;
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
  isExpanded: boolean;
  isDeleting: boolean;
  isStarred: boolean;
  /** Resolved for this row: only the project being renamed re-renders on a keystroke. */
  isEditing: boolean;
  renameDraft: string;
  /** A search or a filter chose the rows: every branch starts open and off-page pins are left out. */
  isFiltered?: boolean;
  sessions: SessionWithProvider[];
  initialSessionsLoaded: boolean;
  isLoadingMoreSessions: boolean;
  currentTime: Date;
  /** The session being renamed, when it belongs to this project. */
  sessionRenameId: string | null;
  sessionRenameDraft: string;
  onRenameDraftChange: (name: string) => void;
  onToggleProject: (projectId: string) => void;
  onProjectSelect: (project: Project) => void;
  onToggleStarProject: (projectId: string) => void;
  onStartEditingProject: (project: Project) => void;
  onCancelEditingProject: () => void;
  onSaveProjectName: (projectId: string, nextName: string) => void;
  onDeleteProject: (project: Project) => void;
  onSessionSelect: (session: SessionWithProvider, projectName: string) => void;
  onArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string, sessionTitle: string) => void;
  onForkSession?: (session: SessionWithProvider) => void;
  onLoadMoreSessions: (projectId: string) => void;
  activeSessions: ReadonlySet<string>;
  backgroundSessionIds: ReadonlySet<string>;
  attentionSessionIds: ReadonlySet<string>;
  onNewSession: (project: Project) => void;
  onStartEditingSession: (projectId: string, sessionId: string, initialName: string) => void;
  onCancelEditingSession: () => void;
  onSaveEditingSession: (projectName: string, sessionId: string, summary: string, provider: LLMProvider) => void;
  /** The sessions ticked in this project's list, or null when it is not the one selecting. */
  selectedSessionIds: ReadonlySet<string> | null;
  onSetSessionSelection: (selection: SidebarSessionSelection) => void;
  onToggleSessionSelected: (projectId: string, sessionId: string) => void;
  onCancelSessionSelection: () => void;
  onDeleteSelectedSessions: (sessionIds: string[]) => void;
  onSelectSessionRange: (projectId: string, sessionId: string, orderedIds: string[]) => void;
  /** Ticked with Ctrl or Shift+click, for the bulk favourite and remove. */
  isProjectChecked: boolean;
  onToggleProjectSelected: (projectId: string) => void;
  /** Bound by the list to the order it shows the projects in. */
  onSelectProjectRange: (projectId: string) => void;
  onCancelProjectSelection: () => void;
  t: TFunction;
};

/** Rendered by SidebarProjectList for one project row, including its expand, rename, star and delete controls. */
function SidebarProjectItem({
  project,
  selectedProject,
  selectedSession,
  isExpanded,
  isDeleting,
  isStarred,
  isEditing,
  renameDraft,
  isFiltered = false,
  sessions,
  initialSessionsLoaded,
  isLoadingMoreSessions,
  currentTime,
  sessionRenameId,
  sessionRenameDraft,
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
  onLoadMoreSessions,
  activeSessions,
  backgroundSessionIds,
  attentionSessionIds,
  onNewSession,
  onStartEditingSession,
  onCancelEditingSession,
  onSaveEditingSession,
  selectedSessionIds,
  onSetSessionSelection,
  onToggleSessionSelected,
  onCancelSessionSelection,
  onDeleteSelectedSessions,
  onSelectSessionRange,
  isProjectChecked,
  onToggleProjectSelected,
  onSelectProjectRange,
  onCancelProjectSelection,
  t,
}: SidebarProjectItemProps) {
  // Project identity is tracked by the DB-assigned `projectId` everywhere
  // after the projectName → projectId migration.
  const isSelected = selectedProject?.projectId === project.projectId;
  const { i18n } = useTranslation();
  const lastActivity = getProjectLastActivity(project);
  // The folder stays in the tooltip: two projects can have the same name.
  const details = lastActivity
    ? `${project.fullPath}\n${t('projects.lastModified', { date: formatDateTime(lastActivity.toISOString(), i18n.language) })}`
    : project.fullPath;
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isEditing || !renameInputRef.current) {
      return;
    }

    let animationFrame = 0;
    const revealInput = () => {
      window.cancelAnimationFrame(animationFrame);
      animationFrame = window.requestAnimationFrame(() => {
        renameInputRef.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
      });
    };

    revealInput();
    window.visualViewport?.addEventListener('resize', revealInput);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      window.visualViewport?.removeEventListener('resize', revealInput);
    };
  }, [isEditing]);

  const isCompact = useCompactSidebar();
  const [isDropTarget, setIsDropTarget] = useState(false);
  const [droppedSession, setDroppedSession] = useState<DraggedSession | null>(null);

  const toggleProject = () => onToggleProject(project.projectId);
  const toggleStarProject = () => onToggleStarProject(project.projectId);

  const saveProjectName = () => {
    onSaveProjectName(project.projectId, renameDraft);
  };

  const selectAndToggleProject = () => {
    if (selectedProject?.projectId !== project.projectId) {
      onProjectSelect(project);
      // Coming from another project, an open one is being looked for, not closed.
      if (isExpanded) return;
    }

    toggleProject();
  };

  const startSelecting = () => {
    // Opening a project drops any selection, so it comes first.
    if (!isExpanded) toggleProject();
    onSetSessionSelection({ projectId: project.projectId, sessionIds: new Set() });
  };
  const startNewSession = () => {
    onProjectSelect(project);
    onNewSession(project);
  };

  const menuItems: ContextMenuItem[] = [
    {
      key: 'newSession',
      label: t('contextMenu.newSession', { defaultValue: 'New session' }),
      icon: Plus,
      onSelect: startNewSession,
    },
    {
      key: 'toggle',
      label: isExpanded
        ? t('contextMenu.collapse', { defaultValue: 'Close' })
        : t('contextMenu.expand', { defaultValue: 'Open' }),
      icon: isExpanded ? ChevronDown : ChevronRight,
      onSelect: selectAndToggleProject,
    },
    {
      key: 'favorite',
      label: isStarred
        ? t('contextMenu.unfavorite', { defaultValue: 'Remove from favorites' })
        : t('contextMenu.favorite', { defaultValue: 'Add to favorites' }),
      icon: Star,
      onSelect: toggleStarProject,
    },
    {
      key: 'selectSessions',
      label: t('sessions.select'),
      icon: CheckSquare,
      disabled: sessions.length === 0,
      onSelect: startSelecting,
    },
    {
      key: 'copyPath',
      label: t('contextMenu.copyPath', { defaultValue: 'Copy path' }),
      icon: Copy,
      onSelect: () => { void copyTextToClipboard(project.fullPath); },
    },
    {
      key: 'rename',
      label: t('contextMenu.rename', { defaultValue: 'Rename' }),
      icon: Edit3,
      showDividerBefore: true,
      onSelect: () => onStartEditingProject(project),
    },
    {
      key: 'remove',
      label: t('contextMenu.removeFromList', { defaultValue: 'Remove from list' }),
      icon: FolderMinus,
      isDanger: true,
      onSelect: () => onDeleteProject(project),
    },
  ];

  const menuLabel = t('contextMenu.projectLabel', { defaultValue: 'Project actions' });
  // Always there on a touch screen; with a mouse they come up on the row.
  const hoverAction = cn(
    'flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md p-0 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:opacity-100 aria-expanded:opacity-100 touch:opacity-100',
    isCompact ? 'h-11 w-11' : 'opacity-0 group-hover:opacity-100',
  );

  return (
    <div
      className={cn('rounded-md', isDeleting && 'pointer-events-none opacity-50', // Drawn over the rows, whose own background would hide it.
        isDropTarget && 'relative after:pointer-events-none after:absolute after:inset-0 after:z-20 after:rounded-md after:border-2 after:border-primary after:bg-primary/10')}
      onDragOver={(event) => {
        if (!getDroppableSession(event, project.projectId)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setIsDropTarget(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDropTarget(false);
      }}
      onDrop={(event) => {
        const session = getDroppableSession(event, project.projectId);
        setIsDropTarget(false);
        if (!session) return;
        event.preventDefault();
        setDroppedSession(session);
      }}
    >
      {droppedSession && <MoveSessionDialog session={droppedSession} project={project} onClose={() => setDroppedSession(null)} />}
      <ContextMenu menuLabel={menuLabel} items={menuItems} disabled={isEditing}>
        <div className="group sticky top-0 z-10 bg-background">
          {isEditing ? (
            <div className="flex items-center gap-1 px-1 py-1">
              <input
                ref={renameInputRef}
                type="text"
                value={renameDraft}
                onChange={(event) => onRenameDraftChange(event.target.value)}
                className={cn(
                  'min-w-0 flex-1 rounded-md border border-primary/50 bg-card px-2 py-1 text-foreground focus:border-primary focus:outline-none',
                  // 16px keeps iOS Safari from zooming the viewport on focus.
                  isCompact ? 'py-2 text-base' : 'text-sm',
                )}
                placeholder={t('projects.projectNamePlaceholder')}
                autoFocus
                autoComplete="off"
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    saveProjectName();
                  }
                  if (event.key === 'Escape') {
                    // Cancelling the rename must not also close the code editor.
                    event.stopPropagation();
                    onCancelEditingProject();
                  }
                }}
              />
              <button type="button" className={cn('flex h-8 w-8 items-center justify-center rounded-md text-green-600 hover:bg-accent dark:text-green-400', isCompact && 'h-11 w-11')} onClick={saveProjectName} title={t('tooltips.save')} aria-label={t('tooltips.save')}>
                <Check className="h-4 w-4" />
              </button>
              <button type="button" className={cn('flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent', isCompact && 'h-11 w-11')} onClick={onCancelEditingProject} title={t('tooltips.cancel')} aria-label={t('tooltips.cancel')}>
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className={cn('flex items-center rounded-md hover:bg-accent/60', isSelected && !selectedSession && 'bg-primary/[0.13]', isProjectChecked && 'bg-primary/10 ring-1 ring-inset ring-primary/40')}>
              {/* Its own button: the arrow only opens or closes, whatever chat is open.
                  Inside the row it first selected the project when a session of
                  another one was open, so it took a second click. */}
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-label={`${isExpanded ? t('contextMenu.collapse', { defaultValue: 'Close' }) : t('contextMenu.expand', { defaultValue: 'Open' })}: ${project.displayName}`}
                data-project-toggle=""
                onClick={() => {
                  onCancelProjectSelection();
                  toggleProject();
                }}
                className="flex min-h-[30px] w-[22px] flex-shrink-0 items-center justify-center self-stretch rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring touch:min-h-11"
              >
                <ChevronRight className={cn('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', isExpanded && 'rotate-90')} aria-hidden />
              </button>
              <button
                type="button"
                aria-expanded={isExpanded}
                title={details}
                aria-pressed={isProjectChecked || undefined}
                // With a mouse, Ctrl/Cmd+click ticks the project and Shift+click
                // the ones up to it; a plain click opens it and drops the ticks.
                onMouseDown={(event) => {
                  // Shift would otherwise select the text of the rows in between.
                  if (event.shiftKey) event.preventDefault();
                }}
                onClick={(event) => {
                  if (!isCompact && (event.ctrlKey || event.metaKey)) {
                    onToggleProjectSelected(project.projectId);
                    return;
                  }
                  if (!isCompact && event.shiftKey) {
                    onSelectProjectRange(project.projectId);
                    return;
                  }
                  onCancelProjectSelection();
                  if (isCompact) toggleProject();
                  else selectAndToggleProject();
                }}
                className="flex min-h-[30px] min-w-0 flex-1 items-center rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring touch:min-h-11"
              >
                {isStarred && (
                  <Star className="mr-1 h-3.5 w-3.5 flex-shrink-0 fill-current text-amber-500" role="img" aria-label={t('header.favorite')} />
                )}
                <span className="truncate text-sm font-semibold text-foreground">{project.displayName}</span>
                <ProjectStatusDot
                  project={project}
                  selectedSessionId={selectedSession?.id}
                  activeSessions={activeSessions}
                  backgroundSessionIds={backgroundSessionIds}
                  attentionSessionIds={attentionSessionIds}
                />
              </button>
              {!isCompact && (
                <button
                  type="button"
                  className={hoverAction}
                  onClick={startNewSession}
                  title={t('sessions.newSession')}
                  aria-label={`${t('sessions.newSession')}: ${project.displayName}`}
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
              {/* On a computer the same entries are on the right click. */}
              {isCompact && (
                <ActionMenu
                  label={menuLabel}
                  ariaLabel={`${menuLabel}: ${project.displayName}`}
                  icon={MoreHorizontal}
                  iconOnly
                  portal
                  variant="ghost"
                  size="icon"
                  triggerClassName={hoverAction}
                  menuClassName="w-[230px] rounded-xl p-1.5 shadow-xl"
                  items={menuItems}
                />
              )}
            </div>
          )}
        </div>
      </ContextMenu>

      <SidebarProjectSessions
        project={project}
        isExpanded={isExpanded}
        isFiltered={isFiltered}
        sessions={sessions}
        selectedSession={selectedSession}
        initialSessionsLoaded={initialSessionsLoaded}
        hasMoreSessions={Boolean(project.sessionMeta?.hasMore)}
        isLoadingMoreSessions={isLoadingMoreSessions}
        activeSessions={activeSessions}
        backgroundSessionIds={backgroundSessionIds}
        attentionSessionIds={attentionSessionIds}
        currentTime={currentTime}
        sessionRenameId={sessionRenameId}
        sessionRenameDraft={sessionRenameDraft}
        onRenameDraftChange={onRenameDraftChange}
        onStartEditingSession={onStartEditingSession}
        onCancelEditingSession={onCancelEditingSession}
        onSaveEditingSession={onSaveEditingSession}
        onProjectSelect={onProjectSelect}
        onSessionSelect={onSessionSelect}
        onArchiveSession={onArchiveSession}
        onDeleteSession={onDeleteSession}
        onForkSession={onForkSession}
        onLoadMoreSessions={onLoadMoreSessions}
        selectedSessionIds={selectedSessionIds}
        onSetSessionSelection={onSetSessionSelection}
        onToggleSessionSelected={onToggleSessionSelected}
        onCancelSessionSelection={onCancelSessionSelection}
        onDeleteSelectedSessions={onDeleteSelectedSessions}
        onSelectSessionRange={onSelectSessionRange}
        t={t}
      />
    </div>
  );
}

/**
 * Memoized: a websocket session delta re-renders the sidebar roughly every
 * 0.5-2s during a run, and a rename keystroke re-renders it per character.
 *
 * Both renames are resolved to scalars by SidebarProjectList and the sorted
 * session array is cached per project, so a keystroke changes props on exactly
 * one row and every other row's compare succeeds. See sidebarRowProps.test.tsx.
 */
export default memo(SidebarProjectItem);
