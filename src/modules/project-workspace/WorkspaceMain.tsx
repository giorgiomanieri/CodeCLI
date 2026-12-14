import React, { useCallback, useEffect, useMemo, useRef, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction, useState } from 'react';

import {
  ChatInterface,
  resolveSideQuestionsPanel,
  SideQuestionsPanel,
  useOnSideQuestionThreadStarted,
  useSideQuestionThreadCount,
} from '@/modules/chat';
import { FileTree } from '@/modules/file-tree';
import { StandaloneShell } from '@/modules/standalone-shell';
import { GitPanel } from '@/modules/git-panel';
import { PluginTabContent } from '@/modules/plugins';
import { BrowserUsePanel, useBrowserUseEnabled } from '@/modules/browser-use';
import { usePaletteOpsRegister } from '@/modules/command-palette';
import { TaskMasterPanel, useTaskMasterProjectSync, useTasksSettings } from '@/modules/task-master';
import type { AppTab, ChatNewSessionTerminal, ChatTerminalInput, DirectoryRevealRequest, Project, ProjectSession, SessionEstablishedContext, SessionNavigationOptions, SettingsMainTab } from '@/shared/types';
import { useSetUiPreference, useUiPreferences } from '@/shared/context/UiPreferencesContext';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import { readSelectedProvider } from '@/shared/selectedProvider';
import { useShellInputBridge } from '@/modules/project-workspace/hooks/useShellInputBridge';
import { useFileOpenResolver } from '@/modules/project-workspace/hooks/useFileOpenResolver';
import { EditorSidebar, useEditorSidebar } from '@/modules/code-editor';
import WorkspaceHeader from '@/modules/project-workspace/WorkspaceHeader';
import WorkspaceStateView from '@/modules/project-workspace/WorkspaceStateView';
import WorkspaceErrorBoundary from '@/modules/project-workspace/WorkspaceErrorBoundary';
import TerminalHooksPrompt from '@/modules/project-workspace/TerminalHooksPrompt';

type WorkspaceMainProps = {
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
  /** The session id the route names, so the composer never mistakes "not resolved yet" for "brand-new chat". */
  routeSessionId?: string | null;
  activeTab: AppTab;
  setActiveTab: Dispatch<SetStateAction<AppTab>>;
  ws: WebSocket | null;
  sendMessage: (message: unknown) => void;
  isMobile: boolean;
  onMenuClick: () => void;
  isLoading: boolean;
  onNavigateToSession: (targetSessionId: string, options?: SessionNavigationOptions) => void;
  /** Opens a blank new session in a project — used by the chat to take a quote into one. */
  onNewSession: (project: Project) => void;
  onSessionEstablished: (sessionId: string, context: SessionEstablishedContext) => void;
  onShowSettings: (tab?: SettingsMainTab) => void;
  externalMessageUpdate: number;
  newSessionTrigger: number;
  /** Switches the app to another project — used by the git panel's Worktrees view. */
  onProjectSelect: (project: Project) => void;
  /** Silently re-syncs the sidebar project list after worktree projects change. */
  onProjectsRefresh: () => void;
  /** Persists a new title for a session; resolves false when the backend refuses it. Used by the header's inline rename. */
  onRenameSession: (sessionId: string, summary: string) => Promise<boolean>;
};

/** Rendered by ProjectMainRegion to show the selected project's active tab: chat, files, shell, git, tasks, browser or a plugin. */
function WorkspaceMain({
  selectedProject,
  selectedSession,
  routeSessionId = null,
  activeTab,
  setActiveTab,
  ws,
  sendMessage,
  isMobile,
  onMenuClick,
  isLoading,
  onNavigateToSession,
  onNewSession,
  onSessionEstablished,
  onShowSettings,
  externalMessageUpdate,
  newSessionTrigger,
  onProjectSelect,
  onProjectsRefresh,
  onRenameSession,
}: WorkspaceMainProps) {
  const preferences = useUiPreferences();
  const { showRawParameters, showThinking, sendByCtrlEnter, chatShellSplit, chatShellSplitHideShell, newSessionsInTerminal, sideQuestionsPanelOpen } = preferences;
  const setPreference = useSetUiPreference();

  // Split view: the chat beside the Shell on one session. Only Claude Code
  // runs in it, and only on desktop, where there is room for both panes.
  const sessionProvider = selectedSession?.__provider || readSelectedProvider();
  const canSplitView = !isMobile && sessionProvider === 'claude';
  const isSplitView = chatShellSplit && canSplitView && (activeTab === 'chat' || activeTab === 'shell');
  const isShellHidden = isSplitView && chatShellSplitHideShell;
  const shellInputBridge = useShellInputBridge();
  // The person's "send to terminal" switch for split view. On by default so the
  // composer writes to the CLI; off leaves the chat mirroring with its usual composer.
  const [sendsToTerminal, setSendsToTerminal] = useState(true);
  // The chat pane's share of the split, in percent, set by dragging the divider.
  const [chatPanePercent, setChatPanePercent] = useState(50);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  // Memoized so React.memo(ChatInterface) is not re-rendered by a new object every render.
  const chatTerminalInput = useMemo<ChatTerminalInput | null>(
    () => (isSplitView ? { bridge: shellInputBridge, enabled: sendsToTerminal } : null),
    [isSplitView, sendsToTerminal, shellInputBridge],
  );

  // New Claude Code sessions start as `claude` in the terminal (desktop only):
  // the composer creates the session, opens split view so its Shell mounts,
  // and types the first message into it through the same bridge.
  const openSplitView = useCallback(() => {
    setPreference('chatShellSplit', true);
  }, [setPreference]);
  const newSessionTerminal = useMemo<ChatNewSessionTerminal | null>(
    () => (newSessionsInTerminal && !isMobile ? { bridge: shellInputBridge, openSplitView } : null),
    [isMobile, newSessionsInTerminal, openSplitView, shellInputBridge],
  );

  // Split view: tell the server which session's terminal hooks this client
  // shows, so the terminal's permission prompts and alerts reach this chat.
  // Sent again after a reconnect (the server forgets a closed socket), and
  // withdrawn when leaving split view or switching session.
  const { isConnected } = useWebSocket();
  const watchedSessionId = isSplitView ? selectedSession?.id ?? null : null;
  useEffect(() => {
    if (!watchedSessionId || !isConnected) return undefined;
    sendMessage({ type: 'terminal-hooks.watch', sessionId: watchedSessionId });
    return () => {
      sendMessage({ type: 'terminal-hooks.watch', sessionId: null });
    };
  }, [isConnected, sendMessage, watchedSessionId]);

  // Side questions panel: the open session's `/btw` threads to the right of
  // the chat (split view included), desktop only. It opens on each new `/btw`.
  const sideQuestionSessionId = selectedSession?.id ?? null;
  const sideQuestionThreadCount = useSideQuestionThreadCount(sideQuestionSessionId);
  const sideQuestionsPanel = resolveSideQuestionsPanel({
    isMobile,
    isChatVisible: activeTab === 'chat' || isSplitView,
    isOpen: sideQuestionsPanelOpen,
    threadCount: sideQuestionThreadCount,
  });
  const openSideQuestionsPanel = useCallback(() => {
    setPreference('sideQuestionsPanelOpen', true);
  }, [setPreference]);
  const closeSideQuestionsPanel = useCallback(() => {
    setPreference('sideQuestionsPanelOpen', false);
  }, [setPreference]);
  const toggleSideQuestionsPanel = useCallback(() => {
    setPreference('sideQuestionsPanelOpen', !sideQuestionsPanelOpen);
  }, [setPreference, sideQuestionsPanelOpen]);
  useOnSideQuestionThreadStarted(sideQuestionSessionId, sideQuestionsPanel.inPanel, openSideQuestionsPanel);

  const toggleSplitView = useCallback(() => {
    setPreference('chatShellSplit', !chatShellSplit);
  }, [chatShellSplit, setPreference]);

  const toggleShellHidden = useCallback(() => {
    setPreference('chatShellSplitHideShell', !chatShellSplitHideShell);
  }, [chatShellSplitHideShell, setPreference]);

  const showShell = useCallback(() => {
    setPreference('chatShellSplitHideShell', false);
  }, [setPreference]);

  const toggleSendsToTerminal = useCallback(() => {
    setSendsToTerminal((current) => !current);
  }, []);

  const handleSplitDividerPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const container = splitContainerRef.current;
    if (!container) {
      return;
    }
    event.preventDefault();
    const handleMove = (moveEvent: PointerEvent) => {
      const bounds = container.getBoundingClientRect();
      if (bounds.width <= 0) {
        return;
      }
      const percent = ((moveEvent.clientX - bounds.left) / bounds.width) * 100;
      // Neither pane may shrink below a usable quarter of the width.
      setChatPanePercent(Math.min(75, Math.max(25, percent)));
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, []);

  const { tasksEnabled, isTaskMasterInstalled } = useTasksSettings();
  const browserUseEnabled = useBrowserUseEnabled();

  useTaskMasterProjectSync(selectedProject);
  // The folder an in-chat `path/` reference asked to reveal. Held as an object
  // so that re-clicking the same folder is a new request the tree acts on.
  const [revealDirectory, setRevealDirectory] = useState<DirectoryRevealRequest | null>(null);

  const shouldShowTasksTab = Boolean(tasksEnabled && isTaskMasterInstalled);
  const shouldShowBrowserTab = browserUseEnabled;

  const {
    editingFile,
    editorWidth,
    editorExpanded,
    hasManualWidth,
    resizeHandleRef,
    handleFileOpen,
    handleCloseEditor,
    handleToggleEditorExpand,
    handleResizeStart,
    handleUnsavedChangesChange,
  } = useEditorSidebar({
    selectedProject,
    isMobile,
  });

  // Resolves bare/partial file references (e.g. links inside chat messages) to
  // real project files before opening them in the in-app editor.
  const resolvedFileOpen = useFileOpenResolver(selectedProject, handleFileOpen);

  useEffect(() => {
    if (!shouldShowTasksTab && activeTab === 'tasks') {
      setActiveTab('chat');
    }
  }, [shouldShowTasksTab, activeTab, setActiveTab]);

  useEffect(() => {
    if (!shouldShowBrowserTab && activeTab === 'browser') {
      setActiveTab('chat');
    }
  }, [shouldShowBrowserTab, activeTab, setActiveTab]);

  // Stable so React.memo(ChatInterface) can bail out: an inline arrow here made
  // every WorkspaceMain render re-render the whole chat tree, including during
  // an editor-divider drag.
  const showAllTasks = useCallback(() => {
    setActiveTab('tasks');
  }, [setActiveTab]);

  const openFile = useCallback((filePath: string) => {
    if (handleFileOpen(filePath)) {
      setActiveTab('files');
    }
  }, [handleFileOpen, setActiveTab]);

  // Opens the editor side panel in place, keeping the current tab (e.g. chat).
  const openFileInEditor = useCallback((filePath: string, line?: number | null) => {
    resolvedFileOpen(filePath, undefined, line);
  }, [resolvedFileOpen]);

  // Directories cannot be read as text: reveal them in the file tree instead.
  const openDirectory = useCallback((directoryPath: string) => {
    setActiveTab('files');
    setRevealDirectory({ path: directoryPath });
  }, [setActiveTab]);

  // Stable arguments keep usePaletteOpsRegister's effect from tearing down and
  // rewriting the whole palette registry on every render.
  usePaletteOpsRegister({ openFile, openFileInEditor, openDirectory });

  if (isLoading) {
    return <WorkspaceStateView mode="loading" isMobile={isMobile} onMenuClick={onMenuClick} />;
  }

  if (!selectedProject) {
    return <WorkspaceStateView mode="empty" isMobile={isMobile} onMenuClick={onMenuClick} />;
  }

  return (
    <div className="flex h-full flex-col">
      <WorkspaceHeader
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        selectedProject={selectedProject}
        selectedSession={selectedSession}
        shouldShowTasksTab={shouldShowTasksTab}
        shouldShowBrowserTab={shouldShowBrowserTab}
        isMobile={isMobile}
        onMenuClick={onMenuClick}
        onRenameSession={onRenameSession}
        canSplitView={canSplitView && (activeTab === 'chat' || activeTab === 'shell')}
        isSplitView={isSplitView}
        sendsToTerminal={sendsToTerminal}
        onToggleSplitView={toggleSplitView}
        isShellHidden={isShellHidden}
        onToggleShellHidden={toggleShellHidden}
        onToggleSendsToTerminal={toggleSendsToTerminal}
        sideQuestionThreadCount={sideQuestionsPanel.inPanel && (activeTab === 'chat' || isSplitView) ? sideQuestionThreadCount : 0}
        isSideQuestionsPanelOpen={sideQuestionsPanel.visible}
        onToggleSideQuestionsPanel={toggleSideQuestionsPanel}
      />

      {isSplitView && <TerminalHooksPrompt />}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className={`flex min-h-0 min-w-[200px] flex-col overflow-hidden ${editorExpanded ? 'hidden' : ''} flex-1`}>
          {/* Split view lays chat and shell out in a row; otherwise this wrapper
              is `contents` and the two stay exclusive tabs as before. The
              wrapper is always rendered so toggling split never remounts either. */}
          <div ref={splitContainerRef} className={isSplitView ? 'flex h-full min-h-0' : 'contents'}>
          <div
            className={`h-full ${activeTab === 'chat' || isSplitView ? 'flex' : 'hidden'} ${isSplitView ? 'min-w-0 shrink-0' : ''}`}
            style={isSplitView ? { width: `${isShellHidden ? 100 : chatPanePercent}%` } : undefined}
          >
            <div className="h-full min-w-0 flex-1">
            <WorkspaceErrorBoundary showDetails>
              <ChatInterface
                isActive={activeTab === 'chat' || isSplitView}
                terminalInput={chatTerminalInput}
                newSessionTerminal={newSessionTerminal}
                selectedProject={selectedProject}
                selectedSession={selectedSession}
                routeSessionId={routeSessionId}
                ws={ws}
                sendMessage={sendMessage}
                onFileOpen={handleFileOpen}
                onNavigateToSession={onNavigateToSession}
                onStartNewSession={onNewSession}
                onSessionEstablished={onSessionEstablished}
                onShowSettings={onShowSettings}
                showRawParameters={showRawParameters}
                showThinking={showThinking}
                sendByCtrlEnter={sendByCtrlEnter}
                externalMessageUpdate={externalMessageUpdate}
                newSessionTrigger={newSessionTrigger}
                onShowAllTasks={tasksEnabled ? showAllTasks : null}
                onShowShell={showShell}
                sideQuestionsInPanel={sideQuestionsPanel.inPanel}
              />
            </WorkspaceErrorBoundary>
            </div>
            {sideQuestionsPanel.visible && (
              <SideQuestionsPanel
                sessionId={sideQuestionSessionId}
                sendMessage={sendMessage}
                isConnected={isConnected}
                onClose={closeSideQuestionsPanel}
              />
            )}
          </div>

          {isSplitView && !isShellHidden && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-valuenow={Math.round(chatPanePercent)}
              className="w-1 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/40"
              onPointerDown={handleSplitDividerPointerDown}
            />
          )}

          {(activeTab === 'shell' || isSplitView) && (
            // Hidden, not unmounted: the pty stays connected and the composer can still write to it.
            <div className={`${isSplitView ? 'h-full min-w-0 flex-1 overflow-hidden' : 'h-full w-full overflow-hidden'} ${isShellHidden ? 'hidden' : ''}`}>
              <StandaloneShell
                project={selectedProject}
                session={selectedSession}
                showHeader={false}
                isActive={activeTab === 'shell' || isSplitView}
                isVisible={!isShellHidden}
                inputBridge={isSplitView ? shellInputBridge : null}
              />
            </div>
          )}
          </div>

          {activeTab === 'files' && (
            <div className="h-full overflow-hidden">
              <FileTree
                selectedProject={selectedProject}
                onFileOpen={handleFileOpen}
                revealDirectory={revealDirectory}
              />
            </div>
          )}

          {activeTab === 'git' && (
            <div className="h-full overflow-hidden">
              <GitPanel
                selectedProject={selectedProject}
                isMobile={isMobile}
                onFileOpen={handleFileOpen}
                onProjectSelect={onProjectSelect}
                onProjectsRefresh={onProjectsRefresh}
              />
            </div>
          )}

          {shouldShowTasksTab && <TaskMasterPanel isVisible={activeTab === 'tasks'} />}

          {shouldShowBrowserTab && activeTab === 'browser' && (
            <div className="h-full overflow-hidden">
              <BrowserUsePanel isVisible={activeTab === 'browser'} onShowSettings={onShowSettings} />
            </div>
          )}

          {activeTab.startsWith('plugin:') && (
            <div className="h-full overflow-hidden">
              <PluginTabContent
                pluginName={activeTab.replace('plugin:', '')}
                selectedProject={selectedProject}
                selectedSession={selectedSession}
              />
            </div>
          )}
        </div>

        <EditorSidebar
          editingFile={editingFile}
          isMobile={isMobile}
          editorExpanded={editorExpanded}
          editorWidth={editorWidth}
          hasManualWidth={hasManualWidth}
          resizeHandleRef={resizeHandleRef}
          onResizeStart={handleResizeStart}
          onCloseEditor={handleCloseEditor}
          onToggleEditorExpand={handleToggleEditorExpand}
          onUnsavedChangesChange={handleUnsavedChangesChange}
          projectPath={selectedProject.path}
          fillSpace={activeTab === 'files'}
        />
      </div>
    </div>
  );
}

export default React.memo(WorkspaceMain);
