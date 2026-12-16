import { SquareTerminal } from 'lucide-react';
import { Fragment } from 'react';
import type { Dispatch, KeyboardEvent, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';

import { Tooltip, PillBar, Pill } from '@/shared/ui';
import type { AppTab } from '@/shared/types';
import { cn } from '@/shared/utils';
import { PluginIcon } from '@/modules/plugins';
import { useWorkspaceTabs } from '@/modules/project-workspace/hooks/useWorkspaceTabs';

type WorkspaceTabsProps = {
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  shouldShowBrowserTab: boolean;
  isTerminalPanelOpen?: boolean;
  /** Shows or hides the session's terminal beside the chat; absent where the session has none. */
  onToggleTerminalPanel?: () => void;
};

/** Rendered by WorkspaceHeader to show the built-in workspace tabs plus any enabled plugin tabs. */
export default function WorkspaceTabs({
  activeTab,
  setActiveTab,
  shouldShowBrowserTab,
  isTerminalPanelOpen = false,
  onToggleTerminalPanel,
}: WorkspaceTabsProps) {
  const { t } = useTranslation(['common', 'settings']);
  const { builtInTabs, pluginTabs } = useWorkspaceTabs(shouldShowBrowserTab);
  const tabs = [...builtInTabs, ...pluginTabs];

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const tabList = event.currentTarget.closest('[role="tablist"]');
    if (!tabList) return;

    const tabButtons = Array.from(tabList.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const currentIndex = tabButtons.indexOf(event.currentTarget);
    let nextIndex: number;

    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabButtons.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabButtons.length) % tabButtons.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabButtons.length - 1;
    else return;

    event.preventDefault();
    tabButtons[nextIndex]?.focus();
    tabButtons[nextIndex]?.click();
  };

  return (
    <div className="flex min-w-max items-center gap-1.5">
    <PillBar
      role="tablist"
      aria-label={t('tabs.views', { defaultValue: 'Workspace views' })}
      className="min-w-max border border-border/40 bg-muted/50 shadow-inner shadow-black/[0.025] dark:shadow-black/10"
    >
      {tabs.map((tab, index) => {
        const isActive = tab.id === activeTab;
        const displayLabel = tab.label;

        return (
          <Fragment key={`${tab.id}-${index}`}>
            {index === builtInTabs.length && pluginTabs.length > 0 && (
              <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />
            )}
            <Tooltip content={displayLabel} position="bottom">
              <Pill
                role="tab"
                aria-label={displayLabel}
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                isActive={isActive}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={handleTabKeyDown}
                className="h-8 max-w-44 px-2.5 py-[5px]"
              >
                {'icon' in tab ? (
                  <tab.icon className="h-3.5 w-3.5 shrink-0" strokeWidth={isActive ? 2.2 : 1.8} />
                ) : (
                  <PluginIcon
                    pluginName={tab.pluginName}
                    iconFile={tab.iconFile}
                    className="flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full"
                  />
                )}
                <span className={`${isActive ? 'inline max-w-28' : 'hidden'} truncate sm:max-w-36 lg:inline`}>
                  {displayLabel}
                </span>
              </Pill>
            </Tooltip>
          </Fragment>
        );
      })}
    </PillBar>
    {/* Beside the tabs, not one of them: it adds the terminal to the chat instead of replacing it. */}
    {onToggleTerminalPanel && (
      <Tooltip content={t('terminalPanel.toggleHint')} position="bottom">
        <button
          type="button"
          onClick={onToggleTerminalPanel}
          aria-pressed={isTerminalPanelOpen}
          aria-label={t('terminalPanel.toggle')}
          className={cn(
            'flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-sm transition-colors',
            isTerminalPanelOpen ? 'border-primary/30 bg-primary/10 text-primary' : 'border-border/40 text-muted-foreground hover:bg-accent hover:text-foreground',
          )}
        >
          <SquareTerminal className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden lg:inline">{t('terminalPanel.toggle')}</span>
        </button>
      </Tooltip>
    )}
    </div>
  );
}
