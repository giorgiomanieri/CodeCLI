import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useBackgroundSessionIdSet, useBusySessionIdSet } from '@/shared/context/SessionProtectionContext';
import ModelBadge from '@/shared/components/ModelBadge';
import { useAllSessionActivity } from '@/shared/hooks/useSessionActivity';
import type { Project, ProjectSession } from '@/shared/types';
import { LLMProviderLogo } from '@/shared/ui';
import { cn, getSessionTitle } from '@/shared/utils';
import { useSessionModel } from '@/modules/chat';
import { useProjectMainState, useProjectSidebarState } from '@/modules/project-workspace/context/ProjectsStateContext';
import WorkspaceTitle from '@/modules/project-workspace/WorkspaceTitle';
import {
  closeSessionTab,
  forgetDismissedTabs,
  getSessionTabs,
  moveSessionTab,
  openSessionTabs,
  subscribeToSessionTabs,
  type SessionTab,
} from '@/modules/project-workspace/utils/sessionTabs';

const toTab = (session: ProjectSession, project: Project): SessionTab => ({
  id: session.id,
  title: getSessionTitle(session),
  provider: session.__provider ?? 'claude',
  projectId: project.projectId,
  projectName: project.displayName,
  model: typeof session.model === 'string' ? session.model : undefined,
});

/** The ids in one string, so that effects run when the set changes and not at every render. */
const toKey = (ids: Iterable<string>): string => [...new Set(ids)].sort().join(' ');
const fromKey = (key: string): string[] => (key ? key.split(' ') : []);

/**
 * The open sessions as tabs, in the header: the ones the person opened and, on
 * their own, those at work. A tab opens its chat, closes with its × or the
 * middle button, and moves by dragging or with Ctrl+Shift+arrows. Passed by
 * ProjectMainRegion to WorkspaceHeader, which shows it in place of the title.
 * Tabs that do not fit in the row scroll with the arrows at its ends.
 */
export default function SessionTabs() {
  const { t } = useTranslation();
  const { selectedProject, selectedSession, activeTab, renameSession } = useProjectMainState();
  const { projects, onSessionSelect, onProjectSelect } = useProjectSidebarState().sidebarSharedProps;
  const tabs = useSyncExternalStore(subscribeToSessionTabs, getSessionTabs);
  const activity = useAllSessionActivity();
  const busyIds = useBusySessionIdSet();
  const backgroundIds = useBackgroundSessionIdSet();
  const dragged = useRef<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // Which arrows have tabs to reach; null while all the tabs fit and no arrow is needed.
  const [scroll, setScroll] = useState<{ left: boolean; right: boolean } | null>(null);
  const selectedId = selectedSession?.id ?? null;

  const known = useMemo(() => new Map(projects.flatMap((project) =>
    (project.sessions ?? []).map((session) => [session.id, { session, tab: toTab(session, project) }] as const))), [projects]);

  const selectedModel = useSessionModel(selectedId) ?? undefined;

  // The session on screen always has a tab. Closing it opens another one, so this runs on a change of session only.
  const selectedTab = selectedSession && selectedProject ? toTab(selectedSession, selectedProject) : null;
  const latestSelected = useRef(selectedTab);
  latestSelected.current = selectedTab;
  useEffect(() => {
    if (latestSelected.current) openSessionTabs([latestSelected.current], { isByPerson: true });
  }, [selectedId]);

  // Kept with the tab, so it still shows when another session is opened.
  useEffect(() => {
    const tab = getSessionTabs().find((candidate) => candidate.id === selectedId);
    if (tab && selectedModel) openSessionTabs([{ ...tab, model: selectedModel }]);
  }, [selectedId, selectedModel]);

  const activeKey = toKey([...busyIds, ...activity.keys()]);
  const previousActive = useRef<string[]>([]);
  useEffect(() => {
    const active = fromKey(activeKey);
    forgetDismissedTabs(previousActive.current.filter((id) => !active.includes(id)));
    previousActive.current = active;
    // New names and projects reach the open tabs too.
    const wanted = new Set([...active, ...getSessionTabs().map((tab) => tab.id)]);
    openSessionTabs([...wanted].flatMap((id) => known.get(id)?.tab ?? []));
  }, [activeKey, known]);

  const updateScroll = useCallback(() => {
    const element = strip.current;
    if (!element || !row.current) return;
    // Against the whole row: the arrows narrow the strip, and would otherwise keep themselves on.
    const isOverflowing = element.scrollWidth > row.current.clientWidth + 1;
    const left = element.scrollLeft > 2;
    const right = element.scrollLeft < element.scrollWidth - element.clientWidth - 2;
    setScroll((current) => {
      if (!isOverflowing) return null;
      return current?.left === left && current.right === right ? current : { left, right };
    });
  }, []);

  useEffect(() => {
    if (!row.current) return undefined;
    const observer = new ResizeObserver(updateScroll);
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [updateScroll]);
  // A title, a model or a tab more changes the width of the tabs, not of the row.
  useEffect(updateScroll);

  const hasArrows = scroll !== null;
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, tabs.length, hasArrows]);

  const renderArrow = (direction: 'left' | 'right') => {
    const label = t(direction === 'left' ? 'navigation.scrollTabsLeft' : 'navigation.scrollTabsRight');
    const Icon = direction === 'left' ? ChevronLeft : ChevronRight;
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={!scroll?.[direction]}
        onClick={() => {
          const width = strip.current?.clientWidth ?? 0;
          strip.current?.scrollBy({ left: (direction === 'left' ? -1 : 1) * Math.max(180, width * 0.65), behavior: 'smooth' });
        }}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60 disabled:pointer-events-none disabled:opacity-30"
      >
        <Icon className="h-4 w-4" />
      </button>
    );
  };

  const open = (tab: SessionTab) => {
    const session = known.get(tab.id)?.session ?? { id: tab.id, summary: tab.title };
    onSessionSelect({ ...session, __provider: tab.provider, __projectId: tab.projectId });
  };

  const close = (tab: SessionTab) => {
    const index = tabs.findIndex((candidate) => candidate.id === tab.id);
    closeSessionTab(tab.id, { isActive: fromKey(activeKey).includes(tab.id) });
    if (tab.id !== selectedId) return;
    const next = tabs[index + 1] ?? tabs[index - 1];
    if (next) open(next);
    else if (selectedProject) onProjectSelect(selectedProject);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, tab: SessionTab) => {
    // Keys typed in the title being renamed, or on the ×, are theirs.
    if (event.target !== event.currentTarget) return;
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const neighbour = tabs[tabs.findIndex((candidate) => candidate.id === tab.id) + step];
    if (event.key === 'Enter' || event.key === ' ') open(tab);
    else if (event.key === 'Delete') close(tab);
    else if (step && neighbour && event.ctrlKey && event.shiftKey) moveSessionTab(tab.id, neighbour.id);
    else if (step && neighbour) strip.current?.querySelector<HTMLElement>(`[data-session-tab="${neighbour.id}"]`)?.focus();
    else return;
    event.preventDefault();
  };

  // Green: free. Orange: at work, in the background too. Red: it waits for an answer.
  const statusOf = (id: string) => {
    const live = activity.get(id);
    const doing = live?.activity === 'tool' && !live.toolName ? 'toolUnknown' : live?.activity;
    const label = doing && doing !== 'idle' ? t(`agentActivity.${doing}`, { ns: 'chat', tool: live?.toolName }) : '';
    const isAtWork = Boolean(label) || busyIds.has(id);
    // A question is a card that holds the turn, or the one Claude's reply ended with.
    if (doing === 'waiting' || (!isAtWork && known.get(id)?.session.asksUser)) {
      return { label: t('agentActivity.waiting', { ns: 'chat' }), color: 'bg-red-500' };
    }
    if (isAtWork && !backgroundIds.has(id)) {
      return { label: label || t('tooltips.processingSessionIndicator', { ns: 'sidebar' }), color: 'bg-orange-500' };
    }
    return backgroundIds.has(id)
      ? { label: label || t('tooltips.backgroundWorkIndicator', { ns: 'sidebar' }), color: 'bg-orange-500' }
      : { label: t('sessionTabs.free'), color: 'bg-green-500' };
  };

  const title = selectedProject && (
    <WorkspaceTitle activeTab={activeTab} selectedProject={selectedProject} selectedSession={selectedSession} onRenameSession={renameSession} isProjectHidden />
  );

  return (
    <div ref={row} className="flex min-w-0 flex-1 items-center gap-1">
      {hasArrows && renderArrow('left')}
      <div
        ref={strip}
        role="tablist"
        aria-label={t('sessionTabs.label')}
        className="scrollbar-hide flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        onScroll={updateScroll}
        onWheel={(event) => { if (event.deltaY) event.currentTarget.scrollLeft += event.deltaY; }}
      >
        {tabs.map((tab) => {
          const isSelected = tab.id === selectedId;
          const status = statusOf(tab.id);
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={isSelected || (!selectedId && tab === tabs[0]) ? 0 : -1}
              aria-selected={isSelected}
              data-session-tab={tab.id}
              title={`${tab.projectName} › ${tab.title}`}
              draggable
              onDragStart={(event) => {
                // Selecting text in the title being renamed is not a drag of the tab.
                if (event.currentTarget.querySelector('input')) {
                  event.preventDefault();
                  return;
                }
                dragged.current = tab.id;
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('application/x-codecli-tab', tab.id);
              }}
              onDragOver={(event) => {
                if (!dragged.current) return;
                event.preventDefault();
                if (dragged.current === tab.id) return;
                // Only past the middle: tabs of different widths would otherwise swap back and forth.
                const box = event.currentTarget.getBoundingClientRect();
                const comesFromLeft = tabs.findIndex((candidate) => candidate.id === dragged.current) < tabs.indexOf(tab);
                const isPastMiddle = event.clientX > box.left + box.width / 2;
                if (comesFromLeft === isPastMiddle) moveSessionTab(dragged.current, tab.id);
              }}
              onDrop={(event) => { if (dragged.current) event.preventDefault(); }}
              onDragEnd={() => { dragged.current = null; }}
              onClick={() => { if (!isSelected || activeTab !== 'chat') open(tab); }}
              onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}
              onAuxClick={(event) => { if (event.button === 1) close(tab); }}
              onKeyDown={(event) => onKeyDown(event, tab)}
              className={cn(
                // As wide as its name, up to a limit. The × keeps its place while hidden: pointing at a tab must not move the others.
                'group flex h-8 max-w-72 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border pl-2 pr-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary/60',
                isSelected
                  ? 'border-border bg-card text-foreground shadow-sm'
                  : 'border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground',
              )}
            >
              {isSelected && activeTab === 'chat' ? title : (
                // Laid out as the title of the open one, weight included: a click must not change the width of the tab.
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center"><LLMProviderLogo provider={tab.provider} className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1 truncate font-medium leading-tight">{tab.title}</span>
                </span>
              )}
              <ModelBadge model={(isSelected && selectedModel) || tab.model} data-session-model="" />
              <span role="status" aria-label={status.label} title={status.label} className={cn('h-2 w-2 shrink-0 rounded-full', status.color)} />
              <button
                type="button"
                tabIndex={-1}
                aria-label={t('sessionTabs.close', { title: tab.title })}
                title={t('sessionTabs.close', { title: tab.title })}
                onClick={(event) => {
                  event.stopPropagation();
                  close(tab);
                }}
                className={cn(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground',
                  !isSelected && 'opacity-0 focus:opacity-100 group-hover:opacity-100',
                )}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
        {/* A project without an open session: the chat about to start. */}
        {!selectedSession && title && <div className="flex h-8 max-w-72 shrink-0 items-center rounded-md border border-border bg-card px-2 shadow-sm">{title}</div>}
      </div>
      {hasArrows && renderArrow('right')}
    </div>
  );
}
