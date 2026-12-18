import { useCallback, useMemo, useRef, useState } from 'react';
import { ChevronRight, Pin, PinOff, Trash2 } from 'lucide-react';
import type { TFunction } from 'i18next';

import { Button } from '@/shared/ui';
import { cn } from '@/shared/utils';
import type { LLMProvider, Project, ProjectSession, SessionWithProvider, SidebarSessionSelection } from '@/shared/types';
import SidebarSessionItem from '@/modules/sidebar/SidebarSessionItem';
import SidebarSubagentList from '@/modules/sidebar/SidebarSubagentList';
import { useAllSessionActivity } from '@/shared/hooks/useSessionActivity';
import { useCompactSidebar } from '@/modules/sidebar/hooks/useCompactSidebar';
import { useSessionPins } from '@/modules/sidebar/hooks/useSessionPins';
import { buildProjectSessionTree } from '@/modules/sidebar/utils/projectSessionTree';
import type { ProjectSessionTreeRow } from '@/modules/sidebar/utils/projectSessionTree';

const FORK_INDENT_PX = 12;
const MAX_FORK_INDENT_DEPTH = 4;
const LAUNCHED_GROUP_STORAGE_PREFIX = 'sidebar.launchedSessionsOpen.';

type SessionTreeEntry = ProjectSessionTreeRow & { continuationDepths: number[] };

/** A session that launched others starts closed, and stays open for the rest of the browser session once opened. */
function readLaunchedGroupOpen(parentId: string): boolean {
  try {
    return sessionStorage.getItem(LAUNCHED_GROUP_STORAGE_PREFIX + parentId) === '1';
  } catch {
    return false;
  }
}

function writeLaunchedGroupOpen(parentId: string, isOpen: boolean): void {
  try {
    if (isOpen) sessionStorage.setItem(LAUNCHED_GROUP_STORAGE_PREFIX + parentId, '1');
    else sessionStorage.removeItem(LAUNCHED_GROUP_STORAGE_PREFIX + parentId);
  } catch {
    // Storage can be unavailable (private mode, quota); the branch then just starts closed.
  }
}

type SidebarProjectSessionsProps = {
  project: Project;
  isExpanded: boolean;
  /** A search or a filter chose the rows: every branch starts open and off-page pins are left out. */
  isFiltered?: boolean;
  sessions: SessionWithProvider[];
  selectedSession: ProjectSession | null;
  initialSessionsLoaded: boolean;
  hasMoreSessions: boolean;
  isLoadingMoreSessions: boolean;
  activeSessions: ReadonlySet<string>;
  backgroundSessionIds: ReadonlySet<string>;
  attentionSessionIds: ReadonlySet<string>;
  currentTime: Date;
  /** The session being renamed, when it belongs to this project. */
  sessionRenameId: string | null;
  sessionRenameDraft: string;
  onRenameDraftChange: (draft: string) => void;
  onStartEditingSession: (projectId: string, sessionId: string, initialName: string) => void;
  onCancelEditingSession: () => void;
  onSaveEditingSession: (projectName: string, sessionId: string, summary: string, provider: LLMProvider) => void;
  onProjectSelect: (project: Project) => void;
  onSessionSelect: (session: SessionWithProvider, projectName: string) => void;
  onArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string, sessionTitle: string) => void;
  onForkSession?: (session: SessionWithProvider) => void;
  onLoadMoreSessions: (projectId: string) => void;
  /** The sessions ticked here, or null when this project's list is not in selection mode. */
  selectedSessionIds: ReadonlySet<string> | null;
  onSetSessionSelection: (selection: SidebarSessionSelection) => void;
  onToggleSessionSelected: (projectId: string, sessionId: string) => void;
  onCancelSessionSelection: () => void;
  onDeleteSelectedSessions: (sessionIds: string[]) => void;
  onSelectSessionRange: (projectId: string, sessionId: string, orderedIds: string[]) => void;
  t: TFunction;
};

function SessionListSkeleton() {
  return (
    <>
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="rounded-md p-2">
          <div className="flex items-start gap-2">
            <div className="mt-0.5 h-3 w-3 animate-pulse rounded-full bg-muted" />
            <div className="flex-1 space-y-1">
              <div className="h-3 animate-pulse rounded bg-muted" style={{ width: `${60 + index * 15}%` }} />
              <div className="h-2 w-1/2 animate-pulse rounded bg-muted" />
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

/** Rendered by SidebarProjectItem to show an expanded project's sessions, delegating each row to SidebarSessionItem. */
export default function SidebarProjectSessions({
  project,
  isExpanded,
  isFiltered = false,
  sessions,
  selectedSession,
  initialSessionsLoaded,
  hasMoreSessions,
  isLoadingMoreSessions,
  activeSessions,
  backgroundSessionIds,
  attentionSessionIds,
  currentTime,
  sessionRenameId,
  sessionRenameDraft,
  onRenameDraftChange,
  onStartEditingSession,
  onCancelEditingSession,
  onSaveEditingSession,
  onProjectSelect,
  onSessionSelect,
  onArchiveSession,
  onDeleteSession,
  onForkSession,
  onLoadMoreSessions,
  selectedSessionIds,
  onSetSessionSelection,
  onToggleSessionSelected,
  onCancelSessionSelection,
  onDeleteSelectedSessions,
  onSelectSessionRange,
  t,
}: SidebarProjectSessionsProps) {
  const isCompact = useCompactSidebar();
  // The rows a Shift+click can tick, in the order shown; read when the click lands,
  // so every row keeps the same callback.
  const rangeOrderRef = useRef<string[]>([]);
  const selectSessionRange = useCallback(
    (projectId: string, sessionId: string) => onSelectSessionRange(projectId, sessionId, rangeOrderRef.current),
    [onSelectSessionRange],
  );
  const pins = useSessionPins();
  const sessionActivity = useAllSessionActivity();
  // The sessions whose subagents are shown; kept here, so a filter that hides a row does not close it.
  const [subagentsOpen, setSubagentsOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggleSubagents = useCallback((sessionId: string) => {
    setSubagentsOpen((previous) => {
      const next = new Set(previous);
      if (!next.delete(sessionId)) next.add(sessionId);
      return next;
    });
  }, []);
  const treeRows = useMemo(() => {
    const projectPins = pins?.sessions.filter((pin) => pin.projectId === project.projectId) ?? [];
    const loadedIds = new Set(sessions.map((session) => session.id));
    const ancestors = new Map(sessions.flatMap((session) => session.forkAncestors ?? []).map((ancestor) => [ancestor.id, ancestor]));
    // Include pins beyond the loaded page without changing page offsets or
    // replacing loaded rows' fork metadata with the smaller pin summaries.
    const offPagePins: SessionWithProvider[] = projectPins.filter((pin) => !isFiltered && !loadedIds.has(pin.sessionId)).map((pin) => ({
      forkedFromSessionId: pin.forkedFromSessionId,
      forkAncestors: pin.forkAncestors,
      ...ancestors.get(pin.sessionId),
      id: pin.sessionId, summary: pin.sessionTitle, __provider: pin.provider,
      __projectId: project.projectId, lastActivity: pin.lastActivity ?? undefined, createdAt: pin.createdAt ?? undefined,
    }));
    return buildProjectSessionTree([...sessions, ...offPagePins], project.projectId, projectPins.map((pin) => pin.sessionId));
  }, [sessions, project.projectId, pins?.sessions, isFiltered]);
  const selectedSessionId = selectedSession?.id ?? null;
  const targetAncestors = useMemo(() => {
    const parents = new Map(treeRows.map((row) => [row.session.id, row.parentId]));
    const reveal = new Set<string>();
    for (const target of [selectedSessionId, sessionRenameId]) {
      let parentId = target ? parents.get(target) : null;
      while (parentId && !reveal.has(parentId)) {
        reveal.add(parentId);
        parentId = parents.get(parentId);
      }
    }
    return reveal;
  }, [treeRows, selectedSessionId, sessionRenameId]);
  // Retain explicit branch collapses, while revealing a newly selected or renamed descendant.
  const [forkTreeState, setForkTreeState] = useState(() => ({
    targetAncestors, selectedSessionId, sessionRenameId, collapsedForks: new Set<string>(),
    launchedGroupToggles: {} as Record<string, boolean>,
  }));
  const { collapsedForks, launchedGroupToggles } = forkTreeState;

  // Reveal a newly selected/renamed fork before committing a hidden row. Later
  // title/activity updates must not undo an explicit collapse by the user.
  if (forkTreeState.selectedSessionId !== selectedSessionId
    || forkTreeState.sessionRenameId !== sessionRenameId
    || forkTreeState.targetAncestors.size !== targetAncestors.size
    || [...targetAncestors].some((id) => !forkTreeState.targetAncestors.has(id))) {
    setForkTreeState({
      targetAncestors, selectedSessionId, sessionRenameId,
      collapsedForks: new Set([...collapsedForks].filter((id) => !targetAncestors.has(id))),
      // A launcher above the target falls back to its stored state, which the
      // reveal below opens.
      launchedGroupToggles: Object.fromEntries(
        Object.entries(launchedGroupToggles).filter(([id]) => !targetAncestors.has(id)),
      ),
    });
  }

  const isBranchOpen = useCallback((row: ProjectSessionTreeRow) => {
    const { id } = row.session;
    // What a session launched can be many rows, so that branch waits to be opened.
    if (row.launchedCount > 0) {
      return launchedGroupToggles[id] ?? (isFiltered || readLaunchedGroupOpen(id) || targetAncestors.has(id));
    }
    return !collapsedForks.has(id);
  }, [collapsedForks, isFiltered, launchedGroupToggles, targetAncestors]);

  const visibleRows = useMemo(() => {
    let hiddenBelowDepth = Infinity;
    const visible: SessionTreeEntry[] = [];
    const continuingAncestors = new Set<number>();
    for (const row of treeRows) {
      if (row.depth > hiddenBelowDepth) continue;
      // Keep sibling rails running through an expanded child's descendants.
      // Only visible columns are retained, so a deep chain stays linear in size.
      for (const railDepth of continuingAncestors) {
        if (railDepth >= row.depth) continuingAncestors.delete(railDepth);
      }
      hiddenBelowDepth = row.hasChildren && !isBranchOpen(row) ? row.depth : Infinity;
      visible.push({ ...row, continuationDepths: [...continuingAncestors] });
      if (row.depth > 0 && row.depth < MAX_FORK_INDENT_DEPTH && !row.isLastSibling) {
        continuingAncestors.add(row.depth);
      }
    }
    return visible;
  }, [treeRows, isBranchOpen]);
  if (!isExpanded) {
    return null;
  }

  const hasSessions = treeRows.length > 0;
  const isSelecting = selectedSessionIds !== null;
  // A session with a response in flight cannot be deleted — the same rule the
  // row's options menu applies — so it is not selectable either.
  const isSessionRunning = (session: SessionWithProvider) =>
    activeSessions.has(session.id) && !backgroundSessionIds.has(session.id);
  const selectableSessionIds = treeRows.filter(({ session }) => !isSessionRunning(session)).map(({ session }) => session.id);
  // Re-derived from the selectable rows rather than read straight off the
  // selection, so a row that started running after it was ticked drops out of
  // the count, the button and the ids the confirmation is opened with.
  const effectiveSelectedIds = selectedSessionIds
    ? selectableSessionIds.filter((sessionId) => selectedSessionIds.has(sessionId))
    : [];
  const checkedSessionIds = new Set(effectiveSelectedIds);
  rangeOrderRef.current = visibleRows.filter(({ session }) => !isSessionRunning(session)).map(({ session }) => session.id);
  const areSelectedPinned = effectiveSelectedIds.length > 0 && effectiveSelectedIds.every((sessionId) => pins?.pinnedIds.has(sessionId));
  // One at a time: the pins provider takes one change at a time.
  const pinSelectedSessions = async () => {
    if (!pins) return;
    for (const sessionId of effectiveSelectedIds) {
      if (pins.pinnedIds.has(sessionId) === areSelectedPinned) await pins.setPinned(sessionId, !areSelectedPinned);
    }
  };
  const allLoadedSelected =
    selectableSessionIds.length > 0 && effectiveSelectedIds.length === selectableSessionIds.length;
  // With more sessions on the server than on screen, the button only reaches the
  // loaded rows, so it offers "Select all loaded" rather than a "Select all" it
  // could not honour. Once those rows are ticked it flips to "Clear" either way.
  const selectAllLabel = allLoadedSelected
    ? t('sessions.clearSelection')
    : hasMoreSessions
      ? t('sessions.selectAllLoaded')
      : t('sessions.selectAll');

  // Opens what is under a session: its forks and the sessions it launched.
  const toggleBranch = (row: ProjectSessionTreeRow) => {
    const { id } = row.session;
    const isOpen = isBranchOpen(row);
    if (row.launchedCount > 0) {
      writeLaunchedGroupOpen(id, !isOpen);
      setForkTreeState((previous) => ({
        ...previous,
        launchedGroupToggles: { ...previous.launchedGroupToggles, [id]: !isOpen },
      }));
      return;
    }
    setForkTreeState((previous) => {
      const next = new Set(previous.collapsedForks);
      if (isOpen) next.add(id);
      else next.delete(id);
      return { ...previous, collapsedForks: next };
    });
  };

  const renderSessionRow = (row: SessionTreeEntry) => {
    const { session, parentId, launchedBy, depth, hasChildren, isLastSibling, continuationDepths } = row;
    const isOpen = hasChildren && isBranchOpen(row);
    const sessionTitle = session.summary || session.name || t('projects.newSession');
    return (
    <div
      key={session.id}
      data-session-id={session.id}
      data-parent-session-id={parentId ?? undefined}
      data-launched-by={launchedBy ?? undefined}
      data-fork-depth={depth}
      data-fork-branch={hasChildren || undefined}
      className="relative flex min-w-0 items-stretch"
      style={depth > 0 ? { paddingLeft: `${Math.min(depth, MAX_FORK_INDENT_DEPTH) * FORK_INDENT_PX}px` } : undefined}
    >
      {parentId && (
        <span
          aria-hidden="true"
          data-fork-connector={isLastSibling ? 'last' : 'branch'}
          className="pointer-events-none absolute inset-y-0"
          style={{ left: `${(Math.min(depth, MAX_FORK_INDENT_DEPTH) - 1) * FORK_INDENT_PX + FORK_INDENT_PX / 2}px`, width: `${FORK_INDENT_PX}px` }}
        >
          <span className={cn('absolute left-0 top-0 border-l border-muted-foreground/50', isLastSibling ? 'bottom-1/2' : 'bottom-0')} />
          <span className="absolute left-0 top-1/2 border-t border-muted-foreground/50" style={{ width: hasChildren ? '6px' : '12px' }} />
        </span>
      )}
      {continuationDepths.map((ancestorDepth) => (
        <span
          key={ancestorDepth}
          aria-hidden="true"
          data-fork-continuation={ancestorDepth}
          className="pointer-events-none absolute inset-y-0 border-l border-muted-foreground/50"
          style={{ left: `${(ancestorDepth - 1) * FORK_INDENT_PX + FORK_INDENT_PX / 2}px` }}
        />
      ))}
      {hasChildren && isOpen && (
        <span
          aria-hidden="true"
          data-fork-stem=""
          className="pointer-events-none absolute bottom-0 border-l border-muted-foreground/50"
          style={{ left: `${Math.min(depth, MAX_FORK_INDENT_DEPTH - 1) * FORK_INDENT_PX + FORK_INDENT_PX / 2}px`, top: 'calc(50% + 7px)' }}
        />
      )}
      {/* Keep the same gutter before each row when branches are added or removed. */}
      <div className={cn('flex-shrink-0', isCompact ? 'w-7' : 'w-[18px]')}>
        {hasChildren && (
          <button
            type="button"
            className={cn(
              'relative flex w-full items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isCompact ? 'h-11' : 'h-7',
            )}
            aria-expanded={isOpen}
            aria-label={t(isOpen ? 'sessions.collapseBranch' : 'sessions.expandBranch', { session: sessionTitle })}
            onClick={() => toggleBranch(row)}
          >
            <ChevronRight className={cn('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', isOpen && 'rotate-90')} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <SidebarSessionItem
          project={project}
          session={session}
          selectedSession={selectedSession}
          isProcessing={isSessionRunning(session)}
          hasBackgroundWork={backgroundSessionIds.has(session.id)}
          activity={sessionActivity.get(session.id)}
          needsAttention={attentionSessionIds.has(session.id)}
          currentTime={currentTime}
          onRenameDraftChange={onRenameDraftChange}
          isEditing={session.id === sessionRenameId}
          renameDraft={session.id === sessionRenameId ? sessionRenameDraft : ''}
          onStartEditingSession={onStartEditingSession}
          onCancelEditingSession={onCancelEditingSession}
          onSaveEditingSession={onSaveEditingSession}
          onProjectSelect={onProjectSelect}
          onSessionSelect={onSessionSelect}
          onArchiveSession={onArchiveSession}
          onDeleteSession={onDeleteSession}
          onForkSession={onForkSession}
          isSelecting={isSelecting}
          isChecked={checkedSessionIds.has(session.id)}
          onToggleSessionSelected={onToggleSessionSelected}
          onSelectSessionRange={selectSessionRange}
          t={t}
        />
        {session.__provider === 'claude' && (
          <SidebarSubagentList
            sessionId={session.id}
            open={subagentsOpen.has(session.id)}
            onToggle={toggleSubagents}
            parentActivity={sessionActivity.get(session.id)}
            t={t}
          />
        )}
      </div>
    </div>
    );
  };

  return (
    <div className="space-y-0.5 pb-1 pl-3">
      {isSelecting && (
        <div className={cn('space-y-0.5', isCompact && 'px-3')}>
              {/* Wraps rather than clips: at the narrowest sidebar width a long
                  translated "Select all loaded" leaves no room for Cancel. */}
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    onSetSessionSelection({
                      projectId: project.projectId,
                      sessionIds: new Set(allLoadedSelected ? [] : selectableSessionIds),
                    })
                  }
                  disabled={selectableSessionIds.length === 0}
                >
                  {selectAllLabel}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                  onClick={onCancelSessionSelection}
                >
                  {t('actions.cancel')}
                </Button>
              </div>
              {pins && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 w-full justify-center gap-2 text-xs font-medium"
                  onClick={() => { void pinSelectedSessions(); }}
                  disabled={effectiveSelectedIds.length === 0 || !pins.ready || pins.pendingSessionId !== null}
                >
                  {areSelectedPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                  {areSelectedPinned ? t('contextMenu.unpin') : t('contextMenu.pin')}
                </Button>
              )}
              <Button
                variant="destructive"
                size="sm"
                className="h-8 w-full justify-center gap-2 bg-red-600 text-xs font-medium text-white hover:bg-red-700"
                onClick={() => onDeleteSelectedSessions(effectiveSelectedIds)}
                disabled={effectiveSelectedIds.length === 0}
              >
                <Trash2 className="h-[18px] w-[18px]" strokeWidth={2.25} />
                {t('sessions.deleteSelected', { count: effectiveSelectedIds.length })}
              </Button>
        </div>
      )}

      {/* A page emptied by deleting every loaded row still has sessions behind
          it on the server, so it keeps its "Load more" instead of "No sessions". */}
      {!initialSessionsLoaded ? (
        <SessionListSkeleton />
      ) : !hasSessions && !hasMoreSessions ? (
        <div className="px-3 py-2 text-left">
          <p className="text-xs text-muted-foreground">{t('sessions.noSessions')}</p>
        </div>
      ) : (
        <>
          <div data-testid="project-session-tree">
            {/* Put spacing inside each row so the fork rails reach the next row. */}
            {visibleRows.map(renderSessionRow)}
          </div>

          {hasMoreSessions && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-full justify-center text-xs text-muted-foreground hover:text-foreground"
              onClick={() => onLoadMoreSessions(project.projectId)}
              disabled={isLoadingMoreSessions}
            >
              {isLoadingMoreSessions ? t('sessions.loadingSessions') : t('sessions.loadMore')}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
