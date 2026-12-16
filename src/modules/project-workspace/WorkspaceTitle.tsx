import { useTranslation } from 'react-i18next';

import { LLMProviderLogo } from '@/shared/ui';
import type { AppTab, Project, ProjectSession } from '@/shared/types';
import { usePlugins } from '@/modules/plugins';
import { getLocalizedPluginText, getSessionTitle } from '@/shared/utils';
import { useSessionTitleRename } from '@/modules/project-workspace/hooks/useSessionTitleRename';

type WorkspaceTitleProps = {
  activeTab: AppTab;
  selectedProject: Project;
  selectedSession: ProjectSession | null;
  /** Persists a new title for a session; resolves false when the backend refuses it. */
  onRenameSession: (sessionId: string, summary: string) => Promise<boolean>;
  /** In a session tab, which has no room for it: the name of the session alone, with the project in its tooltip. */
  isProjectHidden?: boolean;
};

function getTabTitle(activeTab: AppTab, t: (key: string) => string, pluginDisplayName?: string) {
  if (activeTab.startsWith('plugin:') && pluginDisplayName) {
    return pluginDisplayName;
  }

  if (activeTab === 'browser') {
    return t('tabs.browser');
  }

  if (activeTab === 'mods') {
    return t('tabs.mods');
  }

  return t('misc.projectFallback');
}

/**
 * Rendered by WorkspaceHeader to label the workspace with the active session or
 * tab name. On the chat tab the session title can be double-clicked to rename
 * the session in place, as a second way in beside the sidebar's rename.
 */
export default function WorkspaceTitle({
  activeTab,
  selectedProject,
  selectedSession,
  onRenameSession,
  isProjectHidden = false,
}: WorkspaceTitleProps) {
  const { t, i18n } = useTranslation();
  const { plugins } = usePlugins();

  const activePlugin = plugins.find((p) => activeTab === `plugin:${p.name}`);
  const pluginDisplayName = activePlugin && getLocalizedPluginText(activePlugin, i18n).name;

  const showSessionIcon = activeTab === 'chat' && Boolean(selectedSession);
  const showChatNewSession = activeTab === 'chat' && !selectedSession;
  const sessionTitle = selectedSession ? getSessionTitle(selectedSession) : '';

  const {
    isEditing: isRenaming,
    draft: renameDraft,
    isSaving: isSavingRename,
    inputRef: renameInputRef,
    startEditing: startRenaming,
    updateDraft: updateRenameDraft,
    cancelEditing: cancelRenaming,
    handleInputKeyDown: handleRenameKeyDown,
  } = useSessionTitleRename({
    sessionId: selectedSession?.id ?? null,
    currentTitle: sessionTitle,
    onRenameSession,
  });

  return (
    <div className="scrollbar-hide flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
      {showSessionIcon && (
        <div className="flex h-5 w-5 flex-shrink-0 items-center justify-center">
          <LLMProviderLogo provider={selectedSession?.__provider} className="h-4 w-4" />
        </div>
      )}

      <div className="min-w-0 flex-1">
        {activeTab === 'chat' && selectedSession ? (
          <div className="flex min-w-0 items-center gap-1.5">
            {!isProjectHidden && (
              <>
                <span className="max-w-[45%] flex-shrink truncate text-xs text-muted-foreground">{selectedProject.displayName}</span>
                <span aria-hidden="true" className="flex-shrink-0 text-xs text-muted-foreground/50">›</span>
              </>
            )}
            {isRenaming ? (
              <input
                ref={renameInputRef}
                type="text"
                value={renameDraft}
                onChange={(event) => updateRenameDraft(event.target.value)}
                onKeyDown={handleRenameKeyDown}
                // Clicking anywhere else cancels, as the sidebar's rename does.
                onBlur={cancelRenaming}
                readOnly={isSavingRename}
                aria-busy={isSavingRename}
                aria-label={t('mainContent.renameSessionLabel')}
                // Blur cancels, so a touch keyboard needs a key that commits.
                enterKeyHint="done"
                className="min-w-0 max-w-md flex-1 rounded border border-border bg-background px-1.5 py-0.5 text-sm font-medium leading-tight text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            ) : (
              <h2
                title={t('mainContent.renameSessionHint', { title: isProjectHidden ? `${selectedProject.displayName} › ${sessionTitle}` : sessionTitle })}
                onDoubleClick={startRenaming}
                className="min-w-0 cursor-text truncate text-sm font-medium leading-tight text-foreground"
              >
                {sessionTitle}
              </h2>
            )}
          </div>
        ) : showChatNewSession ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="max-w-[45%] flex-shrink truncate text-xs text-muted-foreground">{selectedProject.displayName}</span>
            <span aria-hidden="true" className="flex-shrink-0 text-xs text-muted-foreground/50">›</span>
            <h2 className="min-w-0 truncate text-sm font-medium leading-tight text-foreground">{t('mainContent.newSession')}</h2>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="max-w-[45%] flex-shrink truncate text-xs text-muted-foreground">{selectedProject.displayName}</span>
            <span aria-hidden="true" className="flex-shrink-0 text-xs text-muted-foreground/50">›</span>
            <h2 className="min-w-0 truncate text-sm font-medium leading-tight text-foreground">
              {getTabTitle(activeTab, t, pluginDisplayName)}
            </h2>
          </div>
        )}
      </div>
    </div>
  );
}
