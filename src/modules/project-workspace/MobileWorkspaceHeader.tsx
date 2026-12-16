import { Download, Edit2, MoreVertical, Puzzle, Settings2, SquareTerminal } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { usePaletteOps } from '@/modules/command-palette';
import { useSessionTitleRename } from '@/modules/project-workspace/hooks/useSessionTitleRename';
import { useWorkspaceTabs } from '@/modules/project-workspace/hooks/useWorkspaceTabs';
import MobileMenuButton from '@/modules/project-workspace/MobileMenuButton';
import WorkspaceConnectionStatus from '@/modules/project-workspace/WorkspaceConnectionStatus';
import ModelBadge from '@/shared/components/ModelBadge';
import type { AppTab, Project, ProjectSession } from '@/shared/types';
import { ActionMenu } from '@/shared/ui';
import { cn, getSessionTitle } from '@/shared/utils';

type MobileWorkspaceHeaderProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  selectedProject: Project;
  selectedSession: ProjectSession | null;
  shouldShowBrowserTab: boolean;
  onMenuClick: () => void;
  /** Persists a new title for a session; resolves false when the backend refuses it. */
  onRenameSession: (sessionId: string, summary: string) => Promise<boolean>;
  isTerminalPanelOpen?: boolean;
  /** Absent where the session has no terminal. */
  onToggleTerminalPanel?: () => void;
  sessionModel?: string | null;
};

/**
 * Rendered by WorkspaceHeader on a phone: one 52px bar with the sessions, the
 * title and the terminal. The views, the export, the rename and the quick
 * settings, which a desktop has in sight, are in its menu.
 */
export default function MobileWorkspaceHeader({
  activeTab,
  setActiveTab,
  selectedProject,
  selectedSession,
  shouldShowBrowserTab,
  onMenuClick,
  onRenameSession,
  isTerminalPanelOpen = false,
  onToggleTerminalPanel,
  sessionModel = null,
}: MobileWorkspaceHeaderProps) {
  const { t } = useTranslation(['common', 'sidebar', 'settings', 'chat']);
  const { openChatExport, openQuickSettings } = usePaletteOps();
  const { builtInTabs, pluginTabs } = useWorkspaceTabs(shouldShowBrowserTab);
  const isChat = activeTab === 'chat';
  const sessionTitle = selectedSession ? getSessionTitle(selectedSession) : '';
  const rename = useSessionTitleRename({
    sessionId: isChat ? selectedSession?.id ?? null : null,
    currentTitle: sessionTitle,
    onRenameSession,
  });

  const tabs = [...builtInTabs, ...pluginTabs];
  const title = isChat
    ? sessionTitle || t('mainContent.newSession')
    : tabs.find((tab) => tab.id === activeTab)?.label ?? t('misc.projectFallback');
  const moreLabel = t('sidebar:header.more');
  const hasOpenSession = isChat && selectedSession !== null;

  return (
    // Above the chat, over which its menu opens.
    <header className="pwa-header-safe relative z-30 flex-shrink-0 border-b border-border/50 bg-background">
      <div className="flex h-[52px] min-w-0 items-center px-1">
        <MobileMenuButton onMenuClick={onMenuClick} />

        <div className="min-w-0 flex-1 px-1">
          {rename.isEditing ? (
            <input
              ref={rename.inputRef}
              type="text"
              value={rename.draft}
              onChange={(event) => rename.updateDraft(event.target.value)}
              onKeyDown={rename.handleInputKeyDown}
              onBlur={rename.cancelEditing}
              readOnly={rename.isSaving}
              aria-busy={rename.isSaving}
              aria-label={t('mainContent.renameSessionLabel')}
              // Blur cancels, so a touch keyboard needs a key that commits.
              enterKeyHint="done"
              // 16px keeps iOS Safari from zooming the viewport on focus.
              className="h-10 w-full rounded-lg border border-border bg-background px-2 text-base text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
          ) : (
            <>
              <h2 className="truncate text-sm font-medium leading-5 text-foreground">{title}</h2>
              <p className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-muted-foreground">
                <span className="truncate">{selectedProject.displayName}</span>
                {isChat && <ModelBadge model={sessionModel} data-session-model="" />}
              </p>
            </>
          )}
        </div>

        <WorkspaceConnectionStatus />

        {onToggleTerminalPanel && (
          <button
            type="button"
            onClick={onToggleTerminalPanel}
            aria-pressed={isTerminalPanelOpen}
            aria-label={t('terminalPanel.toggle')}
            className={cn(
              'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg transition-colors',
              isTerminalPanelOpen ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <SquareTerminal className="h-5 w-5" aria-hidden />
          </button>
        )}

        <ActionMenu
          label={moreLabel}
          icon={MoreVertical}
          iconOnly
          variant="ghost"
          size="icon"
          triggerClassName="h-11 w-11 text-muted-foreground [&_svg]:size-5"
          menuClassName="max-h-[calc(100dvh-var(--keyboard-height,0px)-5rem)] w-[min(18rem,calc(100vw-1rem))] overflow-y-auto rounded-xl p-1.5 shadow-xl"
          itemClassName="min-h-11 items-center"
          header={(
            <div className="mb-1 border-b border-border px-3 pb-2 pt-1">
              <p className="line-clamp-3 break-words text-sm font-medium text-foreground">{title}</p>
              <p className="truncate text-xs text-muted-foreground">{selectedProject.displayName}</p>
            </div>
          )}
          items={[
            ...tabs.map((tab) => ({
              key: tab.id,
              label: tab.label,
              icon: 'icon' in tab ? tab.icon : Puzzle,
              isSelected: tab.id === activeTab,
              onSelect: () => setActiveTab(tab.id),
            })),
            ...(hasOpenSession ? [
              { key: 'rename', label: t('sidebar:sessionOptions.rename'), icon: Edit2, showDividerBefore: true, onSelect: rename.startEditing },
              { key: 'export', label: t('chat:export.trigger'), icon: Download, onSelect: openChatExport },
            ] : []),
            { key: 'quickSettings', label: t('settings:quickSettings.title'), icon: Settings2, showDividerBefore: !hasOpenSession, onSelect: openQuickSettings },
          ]}
        />
      </div>
    </header>
  );
}
