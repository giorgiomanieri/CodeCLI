import { memo, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent } from 'react';
import { Archive, Check, CheckSquare, CornerDownRight, Edit2, ExternalLink, GitBranch, Loader2, MoreHorizontal, Pin, PinOff, Square, Star, Terminal, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { Dialog, DialogContent, DialogTitle, LLMProviderLogo, Tooltip } from '@/shared/ui';
import { cn } from '@/shared/utils';
import type { LLMProvider, Project, ProjectSession, SessionActivityState, SessionWithProvider } from '@/shared/types';
import { SESSION_STATUS_COLORS } from '@/shared/constants';
import ContextMenu, { type ContextMenuItem } from '@/shared/components/ContextMenu';
import { getSessionTabs, pinSessionTab, subscribeToSessionTabs, toSessionTab, unpinSessionTab } from '@/shared/sessionTabs';
import { useOptionalSetUiPreference } from '@/shared/context/UiPreferencesContext';
import { useSessionForkingProviders } from '@/shared/hooks/useProviderCapabilities';
import { PROVIDER_LABELS, createSessionViewModel, formatDateTime } from '@/modules/sidebar/utils/sidebarProjectFormatting';
import { useCompactSidebar } from '@/modules/sidebar/hooks/useCompactSidebar';
import { useProviderSessionIdCopy } from '@/modules/sidebar/hooks/useProviderSessionIdCopy';
import SessionRename from '@/modules/sidebar/SessionRename';
import { createNestedSession } from '@/modules/sidebar/utils/createNestedSession';
import { canDragSession, endSessionDrag, startSessionDrag } from '@/modules/sidebar/utils/sessionDrag';
import { useSessionPins } from '@/modules/sidebar/hooks/useSessionPins';

type SidebarSessionItemProps = {
  project: Project;
  session: SessionWithProvider;
  selectedSession: ProjectSession | null;
  isProcessing: boolean;
  /** The session's turn has ended but the agents, workflows or commands it launched still run. */
  hasBackgroundWork: boolean;
  needsAttention: boolean;
  currentTime: Date;
  /** Resolved for this row, so a keystroke elsewhere does not invalidate it. */
  isEditing: boolean;
  renameDraft: string;
  onRenameDraftChange: (draft: string) => void;
  onStartEditingSession: (projectId: string, sessionId: string, initialName: string) => void;
  onCancelEditingSession: () => void;
  onSaveEditingSession: (projectName: string, sessionId: string, summary: string, provider: LLMProvider) => void;
  onProjectSelect: (project: Project) => void;
  onSessionSelect: (session: SessionWithProvider, projectName: string) => void;
  onArchiveSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string, sessionTitle: string) => void;
  /** Branches this session into an independent one; absent when its provider cannot. */
  onForkSession?: (session: SessionWithProvider) => void;
  /** This project's list is in bulk-selection mode: the row acts as a checkbox and hides its options. */
  isSelecting: boolean;
  /** Ticked for the pending bulk delete. Resolved by the list, which never ticks a running row. */
  isChecked: boolean;
  /** What the session's agent is doing; absent when idle. Named by the status dot's tooltip. */
  activity?: SessionActivityState;
  /** Takes the owning projectId so this memoized row binds itself without the list making a closure per row. */
  onToggleSessionSelected: (projectId: string, sessionId: string) => void;
  /** Shift+click: ticks the rows from the last one ticked to this one. */
  onSelectSessionRange?: (projectId: string, sessionId: string) => void;
  t: TFunction;
};

/** Rendered by SidebarProjectSessions for one session row, including its rename, copy, fork, archive and delete controls. */
function SidebarSessionItem({
  project,
  session,
  selectedSession,
  isProcessing,
  hasBackgroundWork,
  needsAttention,
  currentTime,
  isEditing,
  renameDraft,
  onRenameDraftChange,
  onStartEditingSession,
  onCancelEditingSession,
  onSaveEditingSession,
  onProjectSelect,
  onSessionSelect,
  onArchiveSession,
  onDeleteSession,
  onForkSession,
  isSelecting,
  isChecked,
  activity,
  onToggleSessionSelected,
  onSelectSessionRange,
  t,
}: SidebarSessionItemProps) {
  const isCompact = useCompactSidebar();
  const pins = useSessionPins();
  const sessionView = createSessionViewModel(session, currentTime, t);
  const isSelected = selectedSession?.id === session.id;
  const { i18n } = useTranslation();
  // When something last ran in the session, the time the list is sorted by; its start until then.
  const lastRunAt = session.lastActivity || session.createdAt || session.created_at;
  const lastRunDate = formatDateTime(lastRunAt, i18n.language);
  const lastRunLabel = lastRunDate && (
    <time data-session-last-run="" className="truncate text-[11px] text-muted-foreground" dateTime={lastRunAt}>{lastRunDate}</time>
  );
  const isPinned = pins?.pinnedIds.has(session.id) ?? false;
  // Read as a yes or no, so a change to another session's tab does not render this row.
  const hasTab = useSyncExternalStore(subscribeToSessionTabs, () => getSessionTabs().some((tab) => tab.id === session.id));
  const tabActionLabel = t(hasTab ? 'sessionTabs.unpin' : 'sessionTabs.pin', { ns: 'common', title: sessionView.sessionName });
  // The line under the name, only when there is something to say: an empty one left a gap between rows.
  const details = (lastRunLabel || isPinned) ? (
    <div className="flex items-center gap-1 leading-4">
      {lastRunLabel}
      {isPinned && <Star data-session-pinned="" className="h-3 w-3 flex-shrink-0 fill-current text-amber-500" role="img" aria-label={t('filters.pinnedSession')} />}
    </div>
  ) : null;
  const [isMobileOptionsOpen, setIsMobileOptionsOpen] = useState(false);
  const setUiPreference = useOptionalSetUiPreference();
  // One dot says the session's state, as its tab does: it waits for an answer, works (in the background too) or is free.
  const doing = activity?.activity === 'tool' && !activity.toolName ? 'toolUnknown' : activity?.activity;
  const activityLabel = activity && doing !== 'idle' ? t(`agentActivity.${doing}`, { ns: 'chat', tool: activity.toolName }) : '';
  const isWorking = isProcessing || activityLabel !== '';
  // A question is a card that holds the turn, or the one the last reply ended with. The second kind never
  // expires, so it counts only for sessions on the tabs: every old chat that ended asking would blink.
  const isAwaitingAnswer = doing === 'waiting' || (!isWorking && !hasBackgroundWork && hasTab && Boolean(session.asksUser));
  const status = isAwaitingAnswer
    ? { label: t('agentActivity.waiting', { ns: 'chat' }), color: SESSION_STATUS_COLORS.waiting }
    : isWorking
      ? { label: activityLabel || t('tooltips.processingSessionIndicator', 'Processing session'), color: SESSION_STATUS_COLORS.working }
      : hasBackgroundWork
        ? { label: t('tooltips.backgroundWorkIndicator', { defaultValue: 'Background work running' }), color: SESSION_STATUS_COLORS.working }
        // Free: told for the sessions among the tabs and for those with news to read, not for the whole archive.
        : hasTab || isSelected || needsAttention
          ? { label: t('sessionTabs.free', { ns: 'common' }), color: SESSION_STATUS_COLORS.free }
          : null;
  const statusDot = status && (
    <span className="flex h-5 flex-shrink-0 items-center self-start">
      <Tooltip content={status.label} position="top">
        <span role="status" aria-label={status.label} className={cn('block h-2 w-2 rounded-full', status.color)} />
      </Tooltip>
    </span>
  );
  const providerLabel = PROVIDER_LABELS[session.__provider];

  // Copies the provider's session id, from the context menu and the mobile sheet.
  const { copyState, copyLabel, setOptionsOpen, handleCopyAction, isCopyPending, CopyStateIcon } =
    useProviderSessionIdCopy(session.id, providerLabel, t);

  // For the context menu and the mobile sheet alike. The capability request is shared by rows.
  const forkableProviders = useSessionForkingProviders();
  const canFork = Boolean(onForkSession) && forkableProviders.has(session.__provider) && !isProcessing;

  // Sessions are owned by a project identified by `projectId` (DB primary key)
  // after the projectName → projectId migration.
  const selectMobileSession = () => {
    onProjectSelect(project);
    onSessionSelect(session, project.projectId);
  };

  const saveEditedSession = () => {
    onSaveEditingSession(project.projectId, session.id, renameDraft, session.__provider);
  };

  const requestDeleteSession = () => {
    onDeleteSession(session.id, sessionView.sessionName);
  };

  // A running session cannot be deleted, so it cannot be ticked either; the row
  // still renders, locked, instead of disappearing from the list mid-selection.
  const isSelectable = isSelecting && !isProcessing;
  const toggleSelected = () => {
    onToggleSessionSelected(project.projectId, session.id);
  };
  // Space activates neither the desktop anchor nor the compact div, and Enter
  // only the anchor, so both keys are handled here and tick either row alike.
  const handleSelectionKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!isSelectable || (event.key !== ' ' && event.key !== 'Enter')) {
      return;
    }
    event.preventDefault();
    toggleSelected();
  };
  const SelectionIcon = isChecked ? CheckSquare : Square;
  const selectionIcon = isSelecting ? (
    <SelectionIcon
      strokeWidth={2.25}
      className={cn(
        'mt-px h-[18px] w-[18px] flex-shrink-0 self-start',
        isChecked ? 'text-primary' : 'text-muted-foreground',
        !isSelectable && 'opacity-40',
      )}
      aria-hidden="true"
    />
  ) : null;

  const setMobileOptionsOpen = (open: boolean) => {
    setIsMobileOptionsOpen(open);
    setOptionsOpen(open);
    if (!open && isEditing) {
      onCancelEditingSession();
    }
  };

  const startMobileRename = () => {
    onStartEditingSession(project.projectId, session.id, sessionView.sessionName);
  };

  const saveMobileRename = () => {
    saveEditedSession();
    setMobileOptionsOpen(false);
  };

  const canOpenTerminal = session.__provider === 'claude' && setUiPreference !== null;
  const contextMenuItems: ContextMenuItem[] = [
    {
      key: 'open',
      label: t('contextMenu.open', { defaultValue: 'Open' }),
      icon: ExternalLink,
      onSelect: () => (isCompact ? selectMobileSession() : onSessionSelect(session, project.projectId)),
    },
    {
      key: 'rename',
      label: t('contextMenu.rename', { defaultValue: 'Rename' }),
      icon: Edit2,
      onSelect: () => {
        if (isCompact) setMobileOptionsOpen(true);
        startMobileRename();
      },
    },
    ...(pins ? [{
      key: 'pin',
      label: isPinned
        ? t('contextMenu.unpin', { defaultValue: 'Unpin' })
        : t('contextMenu.pin', { defaultValue: 'Pin' }),
      icon: isPinned ? PinOff : Pin,
      disabled: !pins.ready || pins.pendingSessionId !== null,
      onSelect: () => { void pins.setPinned(session.id, !isPinned); },
    }] : []),
    {
      key: 'copySessionId',
      label: copyLabel,
      icon: CopyStateIcon,
      loading: isCopyPending,
      description: copyState === 'error' ? t('sessionOptions.clickToRetry') : undefined,
      closeOnSelect: false,
      onSelect: handleCopyAction,
    },
    ...(canOpenTerminal ? [{
      key: 'terminal',
      label: t('contextMenu.openTerminal', { defaultValue: 'Open terminal' }),
      icon: Terminal,
      onSelect: () => {
        if (isCompact) selectMobileSession();
        else onSessionSelect(session, project.projectId);
        setUiPreference?.('terminalPanelOpen', true);
      },
    }] : []),
    ...(session.__provider === 'claude' ? [{
      key: 'nested',
      label: t('sessions.newNestedSession'),
      description: t('sessions.newNestedSessionHint'),
      icon: CornerDownRight,
      onSelect: () => void createNestedSession(session.id, t),
    }] : []),
    ...(canFork ? [{
      key: 'fork',
      label: t('sessionOptions.fork'),
      description: t('sessionOptions.forkHint'),
      icon: GitBranch,
      onSelect: () => onForkSession?.(session),
    }] : []),
    ...(!isProcessing ? [{
      key: 'archive',
      label: t('sessionOptions.archive'),
      icon: Archive,
      showDividerBefore: true,
      onSelect: () => onArchiveSession(session.id),
    }, {
      key: 'delete',
      label: t('contextMenu.delete', { defaultValue: 'Delete' }),
      icon: Trash2,
      isDanger: true,
      onSelect: requestDeleteSession,
    }] : []),
  ];

  // Model and number of messages are read now and then: the menu tells them, not every row.
  const sessionDetails = [
    t('sessionOptions.providerSession', { provider: providerLabel }),
    session.model,
    sessionView.messageCount > 0 ? t('sessions.messageCount', { count: sessionView.messageCount }) : null,
  ].filter(Boolean).join(' · ');

  const rowContent = (
    <>
      {selectionIcon}
      {/* As tall as the name's line and beside it, not between the name and the date. */}
      <span className={cn('flex h-5 w-5 flex-shrink-0 items-center justify-center', details && 'self-start')}>
        <LLMProviderLogo provider={session.__provider} className="h-[15px] w-[15px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div
          className="truncate text-sm font-normal text-foreground"
          title={sessionView.sessionName}
          onDoubleClick={isCompact ? undefined : (event) => {
            if (isSelecting || isEditing || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            event.stopPropagation();
            onStartEditingSession(project.projectId, session.id, sessionView.sessionName);
          }}
        >
          {sessionView.sessionName}
        </div>
        {details}
      </div>
      {statusDot}
    </>
  );

  return (
    <ContextMenu
      menuLabel={t('contextMenu.sessionLabel', { defaultValue: 'Session actions' })}
      header={(
        <div className="mb-1 max-w-[280px] border-b border-border px-3 py-2">
          <p className="truncate text-xs font-medium text-foreground" title={sessionView.sessionName}>{sessionView.sessionName}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">{sessionDetails}</p>
        </div>
      )}
      items={contextMenuItems}
      onOpenChange={setOptionsOpen}
      disabled={isSelecting}
    >
    <div
      className="group relative"
      draggable={!isCompact && !isSelecting && !isEditing && canDragSession(session)}
      onDragStart={(event) => {
        // A nested row sits inside its parent's: only the one under the pointer moves.
        event.stopPropagation();
        startSessionDrag(event, { sessionId: session.id, name: sessionView.sessionName, projectId: project.projectId });
      }}
      onDragEnd={endSessionDrag}
    >
      {isCompact && (
      <div>
        <div
          role={isSelecting ? 'checkbox' : undefined}
          aria-checked={isSelecting ? isChecked : undefined}
          aria-disabled={isSelecting && !isSelectable ? true : undefined}
          tabIndex={isSelecting ? 0 : undefined}
          className={cn(
            'relative rounded-md px-1 py-1 transition-colors duration-150 active:bg-accent/60',
            isSelected && 'bg-primary/[0.13]',
            isChecked && 'bg-primary/10 ring-1 ring-inset ring-primary/40',
            isAwaitingAnswer && !isSelecting && 'awaiting-answer',
          )}
          onClick={isSelecting ? (isSelectable ? toggleSelected : undefined) : selectMobileSession}
          onKeyDown={isSelecting ? handleSelectionKeyDown : undefined}
        >
          <div className="flex min-h-9 items-center gap-1.5">
            {rowContent}

            {!isSelecting && (
              <>
              <button
                type="button"
                aria-label={t('sessionOptions.titleFor', { session: sessionView.sessionName })}
                aria-haspopup="dialog"
                aria-expanded={isMobileOptionsOpen}
                className="ml-1 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted active:scale-95"
                onClick={(event) => {
                  event.stopPropagation();
                  setMobileOptionsOpen(true);
                }}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
              </>
            )}
          </div>
        </div>

        <Dialog open={isMobileOptionsOpen} onOpenChange={setMobileOptionsOpen}>
          <DialogContent
            aria-describedby="mobile-session-options-description"
            animationClassName="animate-bottom-sheet-content-show motion-reduce:animate-none"
            className="bottom-0 left-0 top-auto max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 px-4 pb-safe-area-inset-bottom pt-3"
          >
            <DialogTitle>{t('sessionOptions.title')}</DialogTitle>
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-muted-foreground/30" aria-hidden="true" />

            <div className="mb-4 flex items-center gap-3 px-1">
              <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-muted">
                <LLMProviderLogo provider={session.__provider} className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground" title={sessionView.sessionName}>
                  {sessionView.sessionName}
                </p>
                <p id="mobile-session-options-description" className="text-xs text-muted-foreground">
                  {sessionDetails}
                </p>
              </div>
            </div>

            {isEditing ? (
              <div className="mb-3 space-y-2">
                <label htmlFor={`mobile-session-rename-${session.id}`} className="block px-1 text-xs font-medium text-muted-foreground">
                  {t('sessionOptions.name')}
                </label>
                <input
                  id={`mobile-session-rename-${session.id}`}
                  type="text"
                  value={renameDraft}
                  onChange={(event) => onRenameDraftChange(event.target.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter') {
                      saveMobileRename();
                    }
                  }}
                  className="w-full rounded-xl border-2 border-primary/40 bg-background px-3 py-3 text-foreground shadow-sm focus:border-primary focus:outline-none"
                  autoFocus
                  autoComplete="off"
                  // 16px keeps iOS Safari from zooming the viewport on focus.
                  style={{ fontSize: '16px' }}
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={saveMobileRename}
                    className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-medium text-primary-foreground transition-transform active:scale-95"
                  >
                    <Check className="h-5 w-5 flex-shrink-0" />
                    {t('actions.save')}
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEditingSession}
                    className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-muted/35 px-4 py-3 text-sm font-medium text-foreground transition-colors active:bg-muted"
                  >
                    <X className="h-5 w-5 flex-shrink-0" />
                    {t('actions.cancel')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={startMobileRename}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-muted/35 px-4 py-3 text-left text-foreground transition-colors active:bg-muted"
                >
                  <Edit2 className="h-5 w-5 flex-shrink-0" />
                  <span className="text-sm font-medium">{t('sessionOptions.rename')}</span>
                </button>

                {pins && (
                  <button
                    type="button"
                    disabled={!pins.ready || pins.pendingSessionId !== null}
                    onClick={() => {
                      setMobileOptionsOpen(false);
                      void pins.setPinned(session.id, !isPinned);
                    }}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-muted/35 px-4 py-3 text-left text-foreground transition-colors active:bg-muted disabled:opacity-50"
                  >
                    {isPinned ? <PinOff className="h-5 w-5 flex-shrink-0" /> : <Pin className="h-5 w-5 flex-shrink-0" />}
                    <span className="text-sm font-medium">{isPinned ? t('contextMenu.unpin') : t('contextMenu.pin')}</span>
                  </button>
                )}

                {session.__provider === 'claude' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOptionsOpen(false);
                      void createNestedSession(session.id, t);
                    }}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-muted/35 px-4 py-3 text-left text-foreground transition-colors active:bg-muted"
                  >
                    <CornerDownRight className="h-5 w-5 flex-shrink-0" />
                    <span className="text-sm font-medium">{t('sessions.newNestedSession')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopyAction}
                  disabled={isCopyPending}
                  className={cn(
                    'flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors',
                    copyState === 'copied'
                      ? 'border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-300'
                      : copyState === 'error'
                        ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                        : 'border-border bg-muted/35 text-foreground active:bg-muted',
                  )}
                >
                  {isCopyPending ? (
                    <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin" />
                  ) : (
                    <CopyStateIcon className="h-5 w-5 flex-shrink-0" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{copyLabel}</span>
                    {copyState === 'error' && (
                      <span className="mt-0.5 block text-xs">{t('sessionOptions.tapToRetry')}</span>
                    )}
                  </span>
                </button>

                {canFork && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOptionsOpen(false);
                      onForkSession?.(session);
                    }}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-muted/35 px-4 py-3 text-left text-foreground transition-colors active:bg-muted"
                  >
                    <GitBranch className="h-5 w-5 flex-shrink-0" />
                    <span>
                      <span className="block text-sm font-medium">{t('sessionOptions.fork')}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {t('sessionOptions.forkHint')}
                      </span>
                    </span>
                  </button>
                )}

                {!isProcessing && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOptionsOpen(false);
                        onArchiveSession(session.id);
                      }}
                      className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-muted/35 px-4 py-3 text-left text-foreground transition-colors active:bg-muted"
                    >
                      <Archive className="h-5 w-5 flex-shrink-0" />
                      <span className="text-sm font-medium">{t('sessionOptions.archive')}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setMobileOptionsOpen(false);
                        requestDeleteSession();
                      }}
                      className="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-red-600 transition-colors active:bg-red-500/10 dark:text-red-400"
                    >
                      <Trash2 className="h-5 w-5 flex-shrink-0" />
                      <span className="text-sm font-medium">{t('sessionOptions.delete')}</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {!isEditing && (
              <button
                type="button"
                onClick={() => setMobileOptionsOpen(false)}
                className="mb-3 mt-2 min-h-11 w-full rounded-xl text-sm font-medium text-muted-foreground transition-colors active:bg-muted"
              >
                {t('actions.cancel')}
              </button>
            )}
          </DialogContent>
        </Dialog>
      </div>
      )}

      {!isCompact && (
      <div>
        <a
          href={`/session/${session.id}`}
          role={isSelecting ? 'checkbox' : undefined}
          aria-checked={isSelecting ? isChecked : undefined}
          aria-disabled={isSelecting && !isSelectable ? true : undefined}
          className={cn(
            'flex min-h-[30px] w-full items-center rounded-md px-1 py-1 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring touch:min-h-11',
            isSelecting ? 'pr-2' : 'pr-8',
            isSelected ? 'bg-primary/[0.13]' : 'hover:bg-accent/60',
            isChecked && 'bg-primary/10 ring-1 ring-inset ring-primary/40',
            isAwaitingAnswer && !isSelecting && 'awaiting-answer',
          )}
          // Left-click keeps in-app navigation; middle-click and the native
          // right-click menu use the href to open a new tab/window. Ctrl/Cmd+click
          // ticks the row and Shift+click the rows up to it, as in a file list;
          // while selecting, every click ticks the row.
          onMouseDown={(event) => {
            // Shift would otherwise select the text of the rows in between.
            if (event.shiftKey) event.preventDefault();
          }}
          onClick={(event) => {
            const isToggleClick = event.metaKey || event.ctrlKey;
            const isRangeClick = event.shiftKey && !isToggleClick;
            if (isSelecting || isToggleClick || isRangeClick) {
              event.preventDefault();
              // A running session cannot be deleted, so it is never ticked.
              if (isProcessing) return;
              if (isRangeClick && onSelectSessionRange) onSelectSessionRange(project.projectId, session.id);
              else toggleSelected();
              return;
            }
            if (event.altKey) return;
            event.preventDefault();
            if (event.detail > 1) return;
            onSessionSelect(session, project.projectId);
          }}
          onKeyDown={isSelecting ? handleSelectionKeyDown : undefined}
        >
          <div className="flex w-full min-w-0 items-center gap-1.5">
            {rowContent}
          </div>
        </a>

        {/* Always in sight. The rename panel takes its place. */}
        {!isSelecting && !isEditing && (
          <button
            type="button"
            aria-label={tabActionLabel}
            aria-pressed={hasTab}
            title={tabActionLabel}
            onClick={() => {
              if (hasTab) unpinSessionTab(session.id);
              else pinSessionTab(toSessionTab(session, project));
            }}
            className={cn(
              'absolute right-1 top-0.5 flex h-7 w-6 items-center justify-center rounded-md outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
              hasTab ? 'text-primary' : 'text-muted-foreground/50',
            )}
          >
            <Pin className={cn('h-3.5 w-3.5', hasTab && 'fill-current')} />
          </button>
        )}

        {!isSelecting && isEditing && (
          <SessionRename
            renameDraft={renameDraft}
            onRenameDraftChange={onRenameDraftChange}
            onCancel={onCancelEditingSession}
            onSave={saveEditedSession}
            t={t}
          />
        )}
      </div>
      )}
    </div>
    </ContextMenu>
  );
}

/**
 * Memoized: a websocket session delta re-renders the sidebar roughly every
 * 0.5-2s during a run, and a rename keystroke re-renders it per character.
 *
 * SidebarProjectSessions hands every row but the one being renamed a constant
 * draft, and the session objects come from a per-project cache, so the compare
 * succeeds for the rest. See sidebarRowProps.test.tsx.
 */
export default memo(SidebarSessionItem);
