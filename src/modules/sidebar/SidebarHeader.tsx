import { Archive, ArrowDownAZ, Bug, ChevronLeft, Clock, FolderPlus, PanelLeftClose, Plus, RefreshCw, Search, Settings, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import type { TFunction } from 'i18next';

import { ActionMenu, Button, Input } from '@/shared/ui';
import { REPOSITORY_URL } from '@/shared/constants';
import { cn } from '@/shared/utils';
import type { SidebarSearchMode } from '@/shared/types';
import { subscribeToUserPreferences, writeUserPreference } from '@/shared/userSettings';
import { readProjectSortOrder } from '@/modules/sidebar/utils/sidebarStoredPreferences';

const GITHUB_ISSUES_URL = `${REPOSITORY_URL}/issues/new`;

type SidebarHeaderProps = {
  isPWA: boolean;
  isMobile: boolean;
  runningSessionsCount: number;
  searchFilter: string;
  onSearchFilterChange: (value: string) => void;
  onClearSearchFilter: () => void;
  searchInMessages: boolean;
  onSearchInMessagesChange: (value: boolean) => void;
  searchMode: SidebarSearchMode;
  onSearchModeChange: (mode: SidebarSearchMode) => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  onNewSession: () => void;
  onCreateProject: () => void;
  /** Hides the sidebar; on a phone, closes the panel that covers the chat. */
  onCollapseSidebar: () => void;
  onShowSettings: () => void;
  t: TFunction;
};

/** Rendered by SidebarContent at the top of the panel: one search, three filters, and everything else in a "…" menu. */
export default function SidebarHeader({
  isPWA,
  isMobile,
  runningSessionsCount,
  searchFilter,
  onSearchFilterChange,
  onClearSearchFilter,
  searchInMessages,
  onSearchInMessagesChange,
  searchMode,
  onSearchModeChange,
  onRefresh,
  isRefreshing,
  onNewSession,
  onCreateProject,
  onCollapseSidebar,
  onShowSettings,
  t,
}: SidebarHeaderProps) {
  const sortOrder = useSyncExternalStore(subscribeToUserPreferences, readProjectSortOrder);
  const isArchive = searchMode === 'archived';
  const placeholder = isArchive ? t('search.archivedPlaceholder') : t('search.placeholder');
  const iconButton = cn(
    'flex-shrink-0 rounded-lg p-0 text-muted-foreground hover:bg-accent/80 hover:text-foreground',
    isMobile ? 'h-11 w-11' : 'h-8 w-8',
  );

  const actions = (
    <div className="flex flex-shrink-0 items-center">
      <Button variant="ghost" size="sm" className={iconButton} onClick={onNewSession} title={t('sessions.newSession')} aria-label={t('sessions.newSession')}>
        <Plus className="h-4 w-4" />
      </Button>
      <ActionMenu
        label={t('header.more')}
        ariaLabel={t('header.more')}
        icon={isRefreshing ? RefreshCw : Settings}
        iconOnly
        portal
        variant="ghost"
        size="sm"
        triggerClassName={cn(iconButton, isRefreshing && '[&_svg]:animate-spin')}
        menuClassName="w-[230px] rounded-xl p-1.5 shadow-xl"
        items={[
          { key: 'newProject', label: t('header.newProject'), icon: FolderPlus, onSelect: onCreateProject },
          { key: 'refresh', label: t('header.refresh'), icon: RefreshCw, disabled: isRefreshing, onSelect: onRefresh },
          sortOrder === 'date'
            ? { key: 'sort', label: t('header.sortByName'), icon: ArrowDownAZ, onSelect: () => writeUserPreference('projectSortOrder', 'name') }
            : { key: 'sort', label: t('header.sortByDate'), icon: Clock, onSelect: () => writeUserPreference('projectSortOrder', 'date') },
          { key: 'archive', label: t('archived.title'), icon: Archive, onSelect: () => onSearchModeChange('archived') },
          { key: 'settings', label: t('actions.settings'), icon: Settings, showDividerBefore: true, onSelect: onShowSettings },
          { key: 'report', label: t('actions.reportIssue'), icon: Bug, onSelect: () => { window.open(GITHUB_ISSUES_URL, '_blank', 'noopener,noreferrer'); } },
        ]}
      />
    </div>
  );

  const closeLabel = isMobile ? t('header.close') : t('tooltips.hideSidebar');
  const CloseIcon = isMobile ? X : PanelLeftClose;
  const closeButton = (
    <Button variant="ghost" size="sm" className={iconButton} onClick={onCollapseSidebar} title={closeLabel} aria-label={closeLabel}>
      <CloseIcon className="h-4 w-4" />
    </Button>
  );

  const filters: { mode: SidebarSearchMode; label: string }[] = [
    { mode: 'projects', label: t('filters.all') },
    { mode: 'pinned', label: t('filters.pinned') },
    { mode: 'running', label: t('filters.running') },
  ];

  return (
    <div className="flex-shrink-0 px-2 pb-1.5 pt-2.5" style={isPWA && isMobile ? { paddingTop: '16px' } : undefined}>
      {isMobile && (
        <div className="mb-1 flex items-center justify-between pl-1.5">
          <h1 className="text-base font-semibold text-foreground">{t('header.title')}</h1>
          <div className="flex flex-shrink-0 items-center">
            {actions}
            {closeButton}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/60" aria-hidden />
          <Input
            type="text"
            placeholder={placeholder}
            aria-label={placeholder}
            value={searchFilter}
            onChange={(event) => onSearchFilterChange(event.target.value)}
            className={cn('rounded-lg border-border bg-card pl-8 pr-8 placeholder:text-muted-foreground/60', isMobile ? 'h-11 pr-11 text-base' : 'h-8 text-sm')}
          />
          {searchFilter && (
            <button
              type="button"
              onClick={onClearSearchFilter}
              aria-label={t('tooltips.clearSearch')}
              className={cn('absolute top-1/2 flex -translate-y-1/2 items-center justify-center rounded-md hover:bg-accent', isMobile ? 'right-0 h-11 w-11' : 'right-1.5 p-1')}
            >
              <X className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          )}
        </div>
        {!isMobile && closeButton}
      </div>

      {searchFilter.trim().length >= 2 && !isArchive && (
        <label className="mt-2 flex cursor-pointer items-center gap-2 px-1 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={searchInMessages}
            onChange={(event) => onSearchInMessagesChange(event.target.checked)}
            className="h-3.5 w-3.5 accent-primary"
          />
          {t('search.inMessages')}
        </label>
      )}

      {isArchive ? (
        <button
          type="button"
          onClick={() => onSearchModeChange('projects')}
          className={cn('mt-2 flex items-center gap-1 rounded-md pr-2 text-xs font-medium text-muted-foreground hover:bg-accent/60 hover:text-foreground', isMobile ? 'min-h-11' : 'min-h-8')}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
          {t('header.backToSessions')}
        </button>
      ) : (
        <div className="mt-2 flex gap-0.5" role="group" aria-label={t('filters.label')}>
          {filters.map(({ mode, label }) => (
            <button
              key={mode}
              type="button"
              aria-pressed={searchMode === mode}
              onClick={() => onSearchModeChange(mode)}
              className={cn(
                'flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1.5 text-[13px] transition-colors',
                isMobile ? 'h-11' : 'h-7',
                searchMode === mode
                  ? 'bg-card font-semibold text-foreground ring-1 ring-border'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span className="truncate">{label}</span>
              {mode === 'running' && runningSessionsCount > 0 && (
                <span className="flex-shrink-0 text-xs tabular-nums text-emerald-600 dark:text-emerald-400">{runningSessionsCount}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {!isMobile && !isArchive && (
        <div className="mt-1.5 flex items-center justify-between pl-1.5">
          <h2 className="text-[12.5px] font-semibold text-muted-foreground">{t('header.projects')}</h2>
          {actions}
        </div>
      )}
    </div>
  );
}
