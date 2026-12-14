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
import TerminalPanel from '@/modules/project-workspace/TerminalPanel';

type WorkspaceMainProps = {
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
  /** The session id the route names, so the composer never mistakes "not resolved yet" for "brand-new chat". */
  routeSessionId?: string | null;
  /** The subagent the route opens read-only under `routeSessionId`: its chat is shown with no composer and no terminal. */
  routeAgentId?: string | null;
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

/** Rendered by ProjectMainRegion to show the selected project's active tab: chat, files, git, tasks, browser or a plugin. */
function WorkspaceMain({
  selectedProject,
  selectedSession,
  routeSessionId = null,
  routeAgentId = null,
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
  const { showRawParameters, showThinking, sendByCtrlEnter, terminalPanelOpen, newSessionsInTerminal, sideQuestionsPanelOpen } = preferences;
  const setPreference = useSetUiPreference();

  // Claude Code sessions run as `claude` in a pty shared by every device: a
  // hidden bridge Shell is always mounted for them (desktop and mobile alike)
  // so the composer can write to it, and the terminal panel is an optional
  // second view of the same pty. Other providers keep the chat as it was.
  const sessionProvider = selectedSession?.__provider || readSelectedProvider();
  // A subagent is only ever read: it gets no terminal, bridge Shell or hooks watch.
  const isClaude = sessionProvider === 'claude' && !routeAgentId;
  const readOnly = useMemo(() => (routeAgentId ? { agentId: routeAgentId } : null), [routeAgentId]);
  const isTerminalPanelOpen = terminalPanelOpen && isClaude && activeTab === 'chat';
  const shellInputBridge = useShellInputBridge();
  // The chat pane's share of the row when the terminal panel is beside it, in
  // percent, set by dragging the divider.
  const [chatPanePercent, setChatPanePercent] = useState(50);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  // Memoized so React.memo(ChatInterface) is not re-rendered by a new object every render.
  const chatTerminalInput = useMemo<ChatTerminalInput | null>(
    () => (isClaude ? { bridge: shellInputBridge, enabled: true } : null),
    [isClaude, shellInputBridge],
  );

  // New Claude Code sessions start as `claude` in the terminal: the composer
  // creates the session and types the first message into the bridge Shell,
  // which is already mounted.
  const newSessionTerminal = useMemo<ChatNewSessionTerminal | null>(
    () => (newSessionsInTerminal && isClaude ? { bridge: shellInputBridge } : null),
    [isClaude, newSessionsInTerminal, shellInputBridge],
  );

  // Tell the server which session's terminal hooks this client shows, so the
  // terminal's permission prompts and alerts reach this chat. Sent again after
  // a reconnect (the server forgets a closed socket), and withdrawn when
  // switching session.
  const { isConnected } = useWebSocket();
  const watchedSessionId = isClaude ? selectedSession?.id ?? null : null;
  useEffect(() => {
    if (!watchedSessionId || !isConnected) return undefined;
    sendMessage({ type: 'terminal-hooks.watch', sessionId: watchedSessionId });
    return () => {
      sendMessage({ type: 'terminal-hooks.watch', sessionId: null });
    };
  }, [isConnected, sendMessage, watchedSessionId]);

  // Side questions panel: the open session's `/btw` threads to the right of
  // the chat (split view included), desktop only. It opens on each new `/btw`.
  const sideQuestionSessionId = routeAgentId ? null : selectedSession?.id ?? null;
  const sideQuestionThreadCount = useSideQuestionThreadCount(sideQuestionSessionId);
  const sideQuestionsPanel = resolveSideQuestionsPanel({
    isMobile,
    isChatVisible: activeTab === 'chat',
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

  const toggleTerminalPanel = useCallback(() => {
    setPreference('terminalPanelOpen', !terminalPanelOpen);
  }, [setPreference, terminalPanelOpen]);

  const openTerminalPanel = useCallback(() => {
    setPreference('terminalPanelOpen', true);
  }, [setPreference]);

  const closeTerminalPanel = useCallback(() => {
    setPreference('terminalPanelOpen', false);
  }, [setPreference]);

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
        isTerminalPanelOpen={isTerminalPanelOpen}
        onToggleTerminalPanel={isClaude && activeTab === 'chat' ? toggleTerminalPanel : undefined}
        sideQuestionThreadCount={sideQuestionsPanel.inPanel && activeTab === 'chat' ? sideQuestionThreadCount : 0}
        isSideQuestionsPanelOpen={sideQuestionsPanel.visible}
        onToggleSideQuestionsPanel={toggleSideQuestionsPanel}
      />

      {isClaude && <TerminalHooksPrompt />}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className={`flex min-h-0 min-w-[200px] flex-col overflow-hidden ${editorExpanded ? 'hidden' : ''} flex-1`}>
          {/* On the chat tab this wrapper lays the chat and the terminal panel
              out in a row (and anchors the full-screen panel on mobile); on the
              other tabs it is `contents`. It is always rendered so opening the
              panel never remounts the chat. */}
          <div ref={splitContainerRef} className={activeTab === 'chat' ? 'relative flex h-full min-h-0' : 'contents'}>
          <div
            className={`h-full ${activeTab === 'chat' ? 'flex min-w-0' : 'hidden'} ${isTerminalPanelOpen && !isMobile ? 'shrink-0' : 'flex-1'}`}
            style={isTerminalPanelOpen && !isMobile ? { width: `${chatPanePercent}%` } : undefined}
          >
            <div className="h-full min-w-0 flex-1">
            <WorkspaceErrorBoundary showDetails>
              <ChatInterface
                isActive={activeTab === 'chat'}
                terminalInput={chatTerminalInput}
                newSessionTerminal={newSessionTerminal}
                selectedProject={selectedProject}
                selectedSession={selectedSession}
                routeSessionId={routeSessionId}
                readOnly={readOnly}
                // Nothing is subscribed over the socket for a subagent: its transcript is read from disk.
                ws={routeAgentId ? null : ws}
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
                onShowShell={openTerminalPanel}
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

          {isTerminalPanelOpen && !isMobile && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-valuenow={Math.round(chatPanePercent)}
              className="w-1 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/40"
              onPointerDown={handleSplitDividerPointerDown}
            />
          )}

          {isTerminalPanelOpen && (
            <TerminalPanel
              open
              onClose={closeTerminalPanel}
              project={selectedProject}
              session={selectedSession}
              isMobile={isMobile}
            />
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

        {isClaude && (
          // Hidden, never unmounted: it keeps the shared pty connected so the composer can always write to it.
          <div className="hidden">
            <StandaloneShell
              project={selectedProject}
              session={selectedSession}
              showHeader={false}
              isActive={activeTab === 'chat'}
              isVisible={false}
              inputBridge={shellInputBridge}
              role="bridge"
            />
          </div>
        )}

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
