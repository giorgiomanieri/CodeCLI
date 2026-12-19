import React, { useCallback, useEffect, useMemo, useRef, type Dispatch, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction, useState } from 'react';

import {
  ChatInterface,
  resolveSideQuestionsPanel,
  SideQuestionsPanel,
  useOnSideQuestionThreadStarted,
  useSessionModel,
  useSideQuestionThreadCount,
} from '@/modules/chat';
import { StandaloneShell } from '@/modules/standalone-shell';
import { PluginTabContent } from '@/modules/plugins';
import { BrowserUsePanel, useBrowserUseEnabled } from '@/modules/browser-use';
import { usePaletteOpsRegister } from '@/modules/command-palette';
import { ClaudeModsPanel } from '@/modules/claude-mods';
import { CodaPanel, useCoda } from '@/modules/coda';
import type { AppTab, ChatNewSessionTerminal, ChatTerminalInput, Project, ProjectSession, SessionEstablishedContext, SessionNavigationOptions, SettingsMainTab } from '@/shared/types';
import { useSetUiPreference, useUiPreferences } from '@/shared/context/UiPreferencesContext';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import { readSelectedProvider } from '@/shared/selectedProvider';
import { useShellInputBridge } from '@/modules/project-workspace/hooks/useShellInputBridge';
import { useSessionPresence } from '@/modules/project-workspace/hooks/useSessionPresence';
import { useCopyPathNotice } from '@/modules/project-workspace/hooks/useCopyPathNotice';
import { usePhoneNotificationsSeen } from '@/modules/project-workspace/hooks/usePhoneNotificationsSeen';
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
  /** Persists a new title for a session; resolves false when the backend refuses it. Used by the header's inline rename. */
  onRenameSession: (sessionId: string, summary: string) => Promise<boolean>;
  /** The open sessions as tabs, for the header. */
  sessionTabs?: ReactNode;
};

/** Rendered by ProjectMainRegion to show the selected project's active tab: chat, browser or a plugin. */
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
  onRenameSession,
  sessionTabs,
}: WorkspaceMainProps) {
  const preferences = useUiPreferences();
  const { showRawParameters, showThinking, sendByCtrlEnter, terminalPanelOpen, newSessionsInTerminal, sideQuestionsPanelOpen, codaPanelOpen } = preferences;
  const setPreference = useSetUiPreference();

  // Claude Code sessions run as `claude` in a pty shared by every device: a
  // hidden bridge Shell is always mounted for them (desktop and mobile alike)
  // so the composer can write to it, and the terminal panel is an optional
  // second view of the same pty. Other providers keep the chat as it was.
  const sessionProvider = selectedSession?.__provider || readSelectedProvider();
  // A subagent is only ever read: it gets no terminal or bridge Shell (its
  // parent stays watched for hooks, see below).
  const isClaude = sessionProvider === 'claude' && !routeAgentId;
  const readOnly = useMemo(() => (routeAgentId ? { agentId: routeAgentId } : null), [routeAgentId]);
  const isTerminalPanelOpen = terminalPanelOpen && isClaude && activeTab === 'chat';
  // A screen for a session that does not exist yet ("Nuova sessione", a project with none
  // selected) gets no bridge: it would start a bare `claude` nobody ever closes. The first
  // message creates the session, and the bridge then starts it with its own id.
  const hasSession = Boolean(selectedSession?.id);
  const hasBridge = isClaude && hasSession;
  const shellInputBridge = useShellInputBridge();
  // The chat pane's share of the row when the terminal panel is beside it, in
  // percent, set by dragging the divider.
  const [chatPanePercent, setChatPanePercent] = useState(50);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  // Memoized so React.memo(ChatInterface) is not re-rendered by a new object every render.
  const chatTerminalInput = useMemo<ChatTerminalInput | null>(
    () => (hasBridge ? { bridge: shellInputBridge, enabled: true } : null),
    [hasBridge, shellInputBridge],
  );

  // New Claude Code sessions start as `claude` in the terminal: the composer
  // creates the session and types the first message into the bridge Shell,
  // which mounts once the session exists.
  const newSessionTerminal = useMemo<ChatNewSessionTerminal | null>(
    () => (newSessionsInTerminal && isClaude ? { bridge: shellInputBridge } : null),
    [isClaude, newSessionsInTerminal, shellInputBridge],
  );

  // Tell the server which session's terminal hooks this client shows, so the
  // terminal's permission prompts and alerts reach this chat. Sent again after
  // a reconnect (the server forgets a closed socket), and withdrawn when
  // switching session.
  // A subagent view keeps watching its parent session: the terminal is the
  // parent's, and its questions stay held for it. Each change of view sends a
  // fresh watch, so back on the parent the server replays its open questions.
  const { isConnected } = useWebSocket();
  useSessionPresence(isConnected, sendMessage);
  const watchedSessionId = sessionProvider === 'claude' ? selectedSession?.id ?? null : null;
  const watchViewKey = routeAgentId ?? '';
  useEffect(() => {
    if (!watchedSessionId || !isConnected) return undefined;
    // From a subagent view the watch says so: the server still notifies the
    // parent's questions, since nobody reads them here (only a banner shows).
    sendMessage({
      type: 'terminal-hooks.watch',
      sessionId: watchedSessionId,
      ...(watchViewKey ? { viewingSubagent: true } : {}),
    });
    return () => {
      sendMessage({ type: 'terminal-hooks.watch', sessionId: null });
    };
  }, [isConnected, sendMessage, watchedSessionId, watchViewKey]);

  // Side questions panel: the open session's `/btw` threads to the right of
  // the chat (split view included), desktop only. It opens on each new `/btw`.
  const sideQuestionSessionId = routeAgentId ? null : selectedSession?.id ?? null;
  const sideQuestionThreadCount = useSideQuestionThreadCount(sideQuestionSessionId);
  const sessionModel = useSessionModel(routeAgentId ? null : selectedSession?.id ?? null);
  // A session seen here takes its notification off the phones.
  usePhoneNotificationsSeen(selectedSession?.id ?? null);
  // The session whose side chat was opened with the composer's button: there it shows even without threads.
  const [sideChatSessionId, setSideChatSessionId] = useState<string | null>(null);
  const sideQuestionsPanel = resolveSideQuestionsPanel({
    isRequested: sideQuestionSessionId !== null && sideChatSessionId === sideQuestionSessionId,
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
    setSideChatSessionId(null);
  }, [setPreference]);
  const toggleSideQuestionsPanel = useCallback(() => {
    setPreference('sideQuestionsPanelOpen', !sideQuestionsPanel.visible);
    setSideChatSessionId(sideQuestionsPanel.visible ? null : sideQuestionSessionId);
  }, [setPreference, sideQuestionsPanel.visible, sideQuestionSessionId]);
  useOnSideQuestionThreadStarted(sideQuestionSessionId, sideQuestionsPanel.inPanel, openSideQuestionsPanel);

  const toggleTerminalPanel = useCallback(() => {
    // The panel stands beside the chat: from another tab the button brings both.
    setActiveTab('chat');
    setPreference('terminalPanelOpen', !isTerminalPanelOpen);
  }, [setActiveTab, setPreference, isTerminalPanelOpen]);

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

  // The project's work queue, beside the chat on desktop only; a phone never reads it.
  const isCodaPanelOpen = codaPanelOpen && !isMobile && activeTab === 'chat';
  const coda = useCoda(isMobile ? null : selectedProject?.fullPath ?? null, isCodaPanelOpen);
  const toggleCodaPanel = useCallback(() => {
    // The panel stands beside the chat: from another tab the button brings both.
    setActiveTab('chat');
    setPreference('codaPanelOpen', !isCodaPanelOpen);
  }, [setActiveTab, setPreference, isCodaPanelOpen]);
  const closeCodaPanel = useCallback(() => {
    setPreference('codaPanelOpen', false);
  }, [setPreference]);
  const openQueuedSession = useCallback((sessionId: string) => {
    onNavigateToSession(sessionId);
  }, [onNavigateToSession]);

  const browserUseEnabled = useBrowserUseEnabled();

  const shouldShowBrowserTab = browserUseEnabled;

  useEffect(() => {
    if (!shouldShowBrowserTab && activeTab === 'browser') {
      setActiveTab('chat');
    }
  }, [shouldShowBrowserTab, activeTab, setActiveTab]);

  // The app has no file editor or file tree any more: every file or folder
  // reference in the chat (message links, tool cards) opens its folder on this
  // computer, and copies its path elsewhere.
  const { notice: copyPathNotice, openPath } = useCopyPathNotice(selectedProject?.projectId ?? null);

  // Stable arguments keep usePaletteOpsRegister's effect from tearing down and
  // rewriting the whole palette registry on every render.
  usePaletteOpsRegister({ openFileInEditor: openPath, openDirectory: openPath });

  if (isLoading) {
    return <WorkspaceStateView mode="loading" isMobile={isMobile} onMenuClick={onMenuClick} />;
  }

  if (!selectedProject) {
    return <WorkspaceStateView mode="empty" isMobile={isMobile} onMenuClick={onMenuClick} />;
  }

  return (
    <div className="flex h-full flex-col">
      {/* Under the header rather than at the bottom, where it covered the
          composer on phones. */}
      {copyPathNotice && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+3.5rem)] z-50 max-w-[90vw] -translate-x-1/2 break-all rounded-lg border border-border bg-popover px-4 py-2 text-sm text-popover-foreground shadow-md"
        >
          {copyPathNotice}
        </div>
      )}
      <WorkspaceHeader
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        selectedProject={selectedProject}
        selectedSession={selectedSession}
        shouldShowBrowserTab={shouldShowBrowserTab}
        isMobile={isMobile}
        onMenuClick={onMenuClick}
        onRenameSession={onRenameSession}
        isTerminalPanelOpen={isTerminalPanelOpen}
        onToggleTerminalPanel={isClaude ? toggleTerminalPanel : undefined}
        sideQuestionThreadCount={sideQuestionsPanel.inPanel && activeTab === 'chat' ? sideQuestionThreadCount : 0}
        isSideQuestionsPanelOpen={sideQuestionsPanel.visible}
        onToggleSideQuestionsPanel={toggleSideQuestionsPanel}
        sessionModel={sessionModel}
        sessionTabs={sessionTabs}
        codaWaitingCount={coda.waitingCount}
        isCodaPanelOpen={isCodaPanelOpen}
        onToggleCodaPanel={isMobile ? undefined : toggleCodaPanel}
      />

      {isClaude && <TerminalHooksPrompt />}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-[200px] flex-1 flex-col overflow-hidden">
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
                onFileOpen={openPath}
                onNavigateToSession={onNavigateToSession}
                onStartNewSession={onNewSession}
                onSessionEstablished={onSessionEstablished}
                onShowSettings={onShowSettings}
                showRawParameters={showRawParameters}
                showThinking={showThinking}
                sendByCtrlEnter={sendByCtrlEnter}
                externalMessageUpdate={externalMessageUpdate}
                newSessionTrigger={newSessionTrigger}
                onShowShell={openTerminalPanel}
                sideQuestionsInPanel={sideQuestionsPanel.inPanel}
                isSideChatOpen={sideQuestionsPanel.visible}
                onToggleSideChat={sideQuestionSessionId ? toggleSideQuestionsPanel : undefined}
              />
            </WorkspaceErrorBoundary>
            </div>
            {isCodaPanelOpen && (
              <CodaPanel snapshot={coda.snapshot} hasError={coda.hasError} onClose={closeCodaPanel} onOpenSession={openQueuedSession} />
            )}
            {sideQuestionsPanel.visible && (
              <SideQuestionsPanel
                sessionId={sideQuestionSessionId}
                sendMessage={sendMessage}
                isConnected={isConnected}
                onClose={closeSideQuestionsPanel}
                model={sessionModel}
                isFullScreen={isMobile}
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

          {shouldShowBrowserTab && activeTab === 'browser' && (
            <div className="h-full overflow-hidden">
              <BrowserUsePanel isVisible={activeTab === 'browser'} onShowSettings={onShowSettings} />
            </div>
          )}

          {activeTab === 'mods' && <ClaudeModsPanel />}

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

        {hasBridge && (
          // Hidden, never unmounted while the session is open: it keeps the shared pty connected so the composer can always write to it.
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
      </div>
    </div>
  );
}

export default React.memo(WorkspaceMain);
