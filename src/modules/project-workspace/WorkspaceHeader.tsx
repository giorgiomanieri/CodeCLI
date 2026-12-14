import { ChevronLeft, ChevronRight, Keyboard, MessageCircleQuestion } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { SessionTokenTotal, type TokenCounts } from '@/modules/chat';
import CacheTimerRing from '@/shared/components/CacheTimerRing';
import ModelBadge from '@/shared/components/ModelBadge';
import type { SessionCacheTimer } from '@/shared/sessionCache';
import type { AppTab, Project, ProjectSession } from '@/shared/types';
import { cn } from '@/shared/utils';
import MobileMenuButton from '@/modules/project-workspace/MobileMenuButton';
import WorkspaceConnectionStatus from '@/modules/project-workspace/WorkspaceConnectionStatus';
import WorkspaceTabs from '@/modules/project-workspace/WorkspaceTabs';
import WorkspaceTitle from '@/modules/project-workspace/WorkspaceTitle';

type WorkspaceHeaderProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  selectedProject: Project;
  selectedSession: ProjectSession | null;
  shouldShowBrowserTab: boolean;
  isMobile: boolean;
  onMenuClick: () => void;
  /** Persists a new title for a session; resolves false when the backend refuses it. */
  onRenameSession: (sessionId: string, summary: string) => Promise<boolean>;
  /** Whether the terminal panel is open beside the chat. */
  isTerminalPanelOpen?: boolean;
  onToggleTerminalPanel?: () => void;
  /** Open side-question threads of the session; the panel button shows only when there is one. */
  sideQuestionThreadCount?: number;
  isSideQuestionsPanelOpen?: boolean;
  onToggleSideQuestionsPanel?: () => void;
  /** What the open session has used so far; nothing is shown while there is none. */
  sessionTokens?: TokenCounts | null;
  /** The model the open session last ran on; no badge while it is unknown. */
  sessionModel?: string | null;
  /** When the open session's prompt cache runs out; no ring while it is unknown. */
  sessionCache?: SessionCacheTimer | null;
};

/** Rendered by WorkspaceMain to show the workspace title and chat connection status alongside the scrollable tab bar. */
export default function WorkspaceHeader({
  activeTab,
  setActiveTab,
  selectedProject,
  selectedSession,
  shouldShowBrowserTab,
  isMobile,
  onMenuClick,
  onRenameSession,
  isTerminalPanelOpen = false,
  onToggleTerminalPanel,
  sideQuestionThreadCount = 0,
  isSideQuestionsPanelOpen = false,
  onToggleSideQuestionsPanel,
  sessionTokens = null,
  sessionModel = null,
  sessionCache = null,
}: WorkspaceHeaderProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const hasOverflow = canScrollLeft || canScrollRight;

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();

    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);

    return () => observer.disconnect();
  }, [updateScrollState]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;

      const maxScrollLeft = el.scrollWidth - el.clientWidth;
      const canMove = event.deltaY < 0 ? el.scrollLeft > 0 : el.scrollLeft < maxScrollLeft;
      if (!canMove) return;

      event.preventDefault();
      const lineMultiplier = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : 1;
      el.scrollBy({ left: event.deltaY * lineMultiplier, behavior: 'auto' });
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const activeTabElement = scrollRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      activeTabElement?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      updateScrollState();
    });

    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, updateScrollState]);

  const scrollTabs = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * Math.max(180, el.clientWidth * 0.65), behavior: 'smooth' });
  };

  return (
    <header className="pwa-header-safe flex-shrink-0 border-b border-border/50 bg-background px-3 py-1 sm:px-4 sm:py-1.5">
      <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-w-0 items-center gap-2 sm:max-w-[min(34%,24rem)] sm:flex-[1_1_18rem]">
          {isMobile && <MobileMenuButton onMenuClick={onMenuClick} />}
          <WorkspaceTitle
            activeTab={activeTab}
            selectedProject={selectedProject}
            selectedSession={selectedSession}
            onRenameSession={onRenameSession}
          />
          <WorkspaceConnectionStatus />
          <ModelBadge model={sessionModel} data-session-model="" />
          {sessionTokens && <SessionTokenTotal counts={sessionTokens} />}
          {sessionCache && (
            <CacheTimerRing lastRequestAt={sessionCache.lastRequestAt} ttlMs={sessionCache.ttlMs} working={sessionCache.working} />
          )}
          {sideQuestionThreadCount > 0 && (
            <button
              type="button"
              onClick={onToggleSideQuestionsPanel}
              aria-pressed={isSideQuestionsPanelOpen}
              title={t('sideQuestions.toggleHint', { count: sideQuestionThreadCount })}
              className={cn(
                'flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs transition-colors',
                isSideQuestionsPanelOpen ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <MessageCircleQuestion className="h-3.5 w-3.5" />
              <span>{t('sideQuestions.toggle')}</span>
              <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium tabular-nums text-foreground">
                {sideQuestionThreadCount}
              </span>
            </button>
          )}
          {onToggleTerminalPanel && (
            <button
              type="button"
              onClick={onToggleTerminalPanel}
              aria-pressed={isTerminalPanelOpen}
              aria-label={t('terminalPanel.toggle')}
              title={t('terminalPanel.toggleHint')}
              className={cn(
                'ml-auto flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs transition-colors sm:ml-0',
                isTerminalPanelOpen ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              <Keyboard className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="-mx-3 min-w-0 sm:mx-0 sm:flex-1">
          <div className="relative ml-auto w-fit max-w-full">
            {canScrollLeft && (
              <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-12 bg-gradient-to-r from-background via-background/90 to-transparent" />
            )}
            <div
              ref={scrollRef}
              onScroll={updateScrollState}
              className={cn(
                'scrollbar-hide max-w-full scroll-smooth overflow-x-auto overscroll-x-contain px-3 [-webkit-overflow-scrolling:touch]',
                hasOverflow ? 'sm:px-9' : 'sm:pl-3 sm:pr-0',
              )}
            >
              <WorkspaceTabs
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                shouldShowBrowserTab={shouldShowBrowserTab}
              />
            </div>
            {canScrollRight && (
              <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-12 bg-gradient-to-l from-background via-background/90 to-transparent" />
            )}

            {canScrollLeft && (
              <button
                type="button"
                onClick={() => scrollTabs(-1)}
                aria-label={t('navigation.scrollTabsLeft', { defaultValue: 'Scroll tabs left' })}
                className="absolute left-1 top-1/2 z-20 hidden h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md border border-border/70 bg-background/95 text-muted-foreground shadow-sm outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60 sm:flex"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
            {canScrollRight && (
              <button
                type="button"
                onClick={() => scrollTabs(1)}
                aria-label={t('navigation.scrollTabsRight', { defaultValue: 'Scroll tabs right' })}
                className="absolute right-1 top-1/2 z-20 hidden h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md border border-border/70 bg-background/95 text-muted-foreground shadow-sm outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/60 sm:flex"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
