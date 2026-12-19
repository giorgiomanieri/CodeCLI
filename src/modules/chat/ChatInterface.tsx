import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownIcon } from 'lucide-react';

import { useTasksSettings } from '@/modules/task-master';
import { usePaletteOpsRegister } from '@/modules/command-palette';
import { useWebSocket } from '@/shared/context/WebSocketContext';
import PermissionContext from '@/modules/chat/context/PermissionContext';
import { MarkdownWorkspaceContext } from '@/modules/chat/context/MarkdownWorkspaceContext';
import { TranscriptSessionContext } from '@/modules/chat/context/TranscriptSessionContext';
import { api, readApiErrorMessage } from '@/shared/api';
import { readDraftText, writeDraftText } from '@/shared/chatDrafts';
import type {
  ChatMessage,
  ChatNewSessionTerminal,
  ChatTerminalInput,
  LLMProvider,
  Project,
  ProjectSession,
  QuoteReference,
  SessionEstablishedContext,
  SessionNavigationOptions,
} from '@/shared/types';
import { appendQuoteToDraft, buildQuoteBlock, setPendingQuoteJump } from '@/modules/chat/utils/quoteReply';
import { writeSelectedProvider } from '@/shared/selectedProvider';
import { AGENT_DISPLAY_NAMES } from '@/shared/constants';
import { endsWithLimitNotice, isSpokenReply, readHandoffReply } from '@/modules/chat/utils/agentHandoff';
import { useChatProviderState } from '@/modules/chat/hooks/useChatProviderState';
import { useScheduledMessages } from '@/modules/chat/composer/useScheduledMessages';
import { useChatSessionState } from '@/modules/chat/hooks/useChatSessionState';
import { useChatRealtimeHandlers } from '@/modules/chat/hooks/useChatRealtimeHandlers';
import { useChatComposerState } from '@/modules/chat/hooks/useChatComposerState';
import { useSessionStore } from '@/modules/chat/hooks/useSessionStore';
import ModelBadge from '@/shared/components/ModelBadge';
import ChatBackground from '@/shared/components/ChatBackground';
import ChatProperties from '@/modules/chat/ChatProperties';
import { useChatBackground } from '@/shared/context/AppearanceContext';
import { cn } from '@/shared/utils';
import { CodeModeToggle } from '@/modules/claude-mods';
import { findTaskProgress } from '@/modules/chat/utils/taskProgress';
import { findRunningOperation, type RunningOperation } from '@/modules/chat/utils/runningOperation';
import { publishSessionModel } from '@/modules/chat/utils/sessionModel';
import { subagentStoreKey } from '@/modules/chat/utils/subagentStoreKey';
import BypassPermissionsNotice from '@/modules/chat/composer/BypassPermissionsNotice';
import { readSessionTurn } from '@/modules/chat/utils/sessionTurn';
import { messageTokenCounts, publishSessionTokens, sumSessionTokens } from '@/modules/chat/utils/tokenUsage';
import { useDeviceSettings } from '@/shared/hooks/useDeviceSettings';
import { useRunningSubagents } from '@/shared/hooks/useRunningSubagents';
import { useSessionSubagents } from '@/shared/hooks/useSessionSubagents';
import { terminalAttentionTarget, useTerminalAttention } from '@/modules/chat/hooks/useTerminalAttention';
import { useSessionActivity } from '@/shared/hooks/useSessionActivity';
import { useSessionCachePublication } from '@/modules/chat/hooks/useSessionCachePublication';
import AgentActivityIcon from '@/shared/components/AgentActivityIcon';
import {
  useProcessingSessions,
  useSessionProtectionActions,
} from '@/shared/context/SessionProtectionContext';
import { MobileChatContext } from '@/modules/chat/context/MobileChatContext';
import { RecentImagesContext } from '@/modules/chat/context/RecentImagesContext';
import { RunningToolContext } from '@/modules/chat/context/RunningToolContext';
import ChatMessagesPane from '@/modules/chat/transcript/ChatMessagesPane';
import ChatComposer from '@/modules/chat/composer/ChatComposer';
import ChromeTaskNotice from '@/modules/chat/composer/ChromeTaskNotice';
import MissingCliNotice from '@/modules/chat/composer/MissingCliNotice';
import MobileOpenQuestion from '@/modules/chat/composer/MobileOpenQuestion';
import OpenQuestionCard from '@/modules/chat/composer/OpenQuestionCard';
import { findClosingQuestion, readOpenQuestion } from '@/modules/chat/utils/openQuestion';
import { findRecentImagePaths } from '@/modules/chat/utils/questionImages';
import { revealQuestion } from '@/modules/chat/utils/revealQuestion';
import TerminalAttentionNotice from '@/modules/chat/composer/TerminalAttentionNotice';
import TerminalDialogCard from '@/modules/chat/composer/TerminalDialogCard';
import { TerminalModsBands, TerminalModsPane } from '@/modules/chat/terminal-mods/TerminalMods';
import { useTerminalLiveText } from '@/modules/chat/hooks/useTerminalLiveText';
import { useTerminalDialog, useUncoveredTerminalDialog } from '@/modules/chat/hooks/useTerminalDialog';
import ParentQuestionNotice from '@/modules/chat/composer/ParentQuestionNotice';
import { useParentSessionQuestions } from '@/modules/chat/hooks/useParentSessionQuestions';
import CommandResultModal from '@/modules/chat/modals/CommandResultModal';

/** Ctrl+B: Claude Code moves the running command to the background. */
const SEND_TO_BACKGROUND_KEY = '\x02';
/** The tools Claude Code can move to the background while they run. */
const BACKGROUND_TOOLS = /^(Bash|PowerShell|REPL|Agent|Task)$/;

type ChatInterfaceProps = {
  isActive: boolean;
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
  /** The session id the route names, when it names one; see `routeSessionId` on the composer. */
  routeSessionId?: string | null;
  ws: WebSocket | null;
  sendMessage: (message: unknown) => void;
  onFileOpen?: (filePath: string, diffInfo?: any) => void;
  onNavigateToSession?: (targetSessionId: string, options?: SessionNavigationOptions) => void;
  /** Opens a blank new session in a project, as the sidebar's New Session does. */
  onStartNewSession?: (project: Project) => void;
  onSessionEstablished?: (sessionId: string, context: SessionEstablishedContext) => void;
  onShowSettings?: () => void;
  showRawParameters?: boolean;
  showThinking?: boolean;
  sendByCtrlEnter?: boolean;
  /** Split view: lets the composer write to the terminal beside the chat instead of starting a chat turn. */
  terminalInput?: ChatTerminalInput | null;
  /** Set while new Claude Code sessions start in the terminal; see `useChatComposerState`. */
  newSessionTerminal?: ChatNewSessionTerminal | null;
  externalMessageUpdate?: number;
  newSessionTrigger?: number;
  onTaskClick?: (...args: unknown[]) => void;
  onShowAllTasks?: (() => void) | null;
  /** Brings a hidden Shell back in the split view; used by the terminal alerts. */
  onShowShell?: () => void;
  /** The side questions panel beside the chat shows the asides (desktop), so the transcript leaves them out. */
  sideQuestionsInPanel?: boolean;
  /** Whether the side chat is open on this session. */
  isSideChatOpen?: boolean;
  /** Opens or closes the side chat; absent while there is no session to ask about. */
  onToggleSideChat?: () => void;
  /**
   * Shows one subagent of `selectedSession` as a read-only chat: its transcript
   * is read from the server (and again whenever it changes), the composer and
   * everything that writes to the session or its terminal are left out, and a
   * header leads back to the parent session.
   */
  readOnly?: { agentId: string } | null;
};

/**
 * Used by the project-workspace module (via the chat barrel) to render a
 * project session's chat tab; it owns the session, provider, realtime and
 * composer state that ChatMessagesPane and ChatComposer render.
 */

function ChatInterface({
  isActive,
  selectedProject,
  selectedSession: selectedSessionProp,
  routeSessionId = null,
  ws,
  sendMessage,
  onFileOpen,
  onNavigateToSession,
  onStartNewSession,
  onSessionEstablished,
  onShowSettings,
  showRawParameters,
  showThinking,
  sendByCtrlEnter,
  terminalInput = null,
  newSessionTerminal = null,
  externalMessageUpdate,
  newSessionTrigger,
  onShowAllTasks,
  onShowShell,
  sideQuestionsInPanel = false,
  isSideChatOpen = false,
  onToggleSideChat,
  readOnly = null,
}: ChatInterfaceProps) {
  const { tasksEnabled, isTaskMasterInstalled } = useTasksSettings();
  const { subscribe, isConnected } = useWebSocket();
  const { t } = useTranslation('chat');
  const { isMobile } = useDeviceSettings({ trackPWA: false });
  const processingSessions = useProcessingSessions();
  const {
    markSessionProcessing: onSessionProcessing,
    markSessionIdle: onSessionIdle,
    markSessionBackground: onSessionBackground,
    getSessionActivity,
  } = useSessionProtectionActions();

  const sessionStore = useSessionStore();

  // A subagent view reads its transcript through the session store like any
  // chat does, under a key of its own (see subagentStoreKey), so everything
  // below works on that key and never on the parent session's rows.
  const parentSessionId = selectedSessionProp?.id ?? null;
  const readOnlyAgentId = readOnly?.agentId ?? null;
  const subagentKey = parentSessionId && readOnlyAgentId ? subagentStoreKey(parentSessionId, readOnlyAgentId) : null;
  const selectedSession = useMemo<ProjectSession | null>(
    () => (selectedSessionProp && subagentKey ? { ...selectedSessionProp, id: subagentKey } : selectedSessionProp),
    [selectedSessionProp, subagentKey],
  );
  const streamTimerRef = useRef<number | null>(null);
  // When each session's `chat.subscribe` was last sent; idle acks older than
  // a later local request are discarded as stale.
  const statusCheckSentAtRef = useRef(new Map<string, number>());
  // Highest live `seq` observed per session. Written by the realtime handler
  // on every sequenced frame, read whenever a `chat.subscribe` is sent so the
  // server replays only the events this client actually missed.
  const lastSeqRef = useRef(new Map<string, number>());

  const resetStreamingState = useCallback(() => {
    if (streamTimerRef.current) {
      clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
  }, []);

  const {
    chatMessages,
    showEarlierConversation,
    addMessage,
    sessionActivity,
    isProcessing,
    canAbortSession,
    currentSessionId,
    setCurrentSessionId,
    isLoadingSessionMessages,
    isLoadingMoreMessages,
    hasMoreMessages,
    totalMessages,
    isUserScrolledUp,
    setIsUserScrolledUp,
    tokenBudget,
    setTokenBudget,
    visibleMessageCount,
    visibleMessages,
    loadEarlierMessages,
    revealMessage,
    revealQuoteSource,
    loadAllMessages,
    loadFullTranscript,
    allMessagesLoaded,
    isLoadingAllMessages,
    loadAllJustFinished,
    showLoadAllOverlay,
    createDiff,
    scrollContainerRef,
    scrollToBottom,
    scrollToBottomAndReset,
    handleScroll,
    requestLatestMessages,
  } = useChatSessionState({
    isActive,
    terminalOwned: Boolean(terminalInput),
    selectedProject,
    selectedSession,
    ws,
    sendMessage,
    externalMessageUpdate,
    newSessionTrigger,
    processingSessions,
    onSessionIdle,
    resetStreamingState,
    statusCheckSentAtRef,
    lastSeqRef,
    sessionStore,
  });

  const {
    provider,
    setProvider,
    providerModels,
    currentProviderEffort,
    currentProviderEffortOptions,
    currentProviderModel,
    currentProviderModelOptions,
    permissionMode,
    pendingPermissionRequests,
    setPendingPermissionRequests,
    availablePermissionModes,
    selectPermissionMode,
    cyclePermissionMode,
    providerModelCatalog,
    providerModelsLoading,
    providerModelActions,
    selectProviderModel,
    setStoredProviderModel,
    seedSessionSelection,
    savesPickOnSession,
    selectProviderEffort,
    resolvePermissionModeForProvider,
    supportsMessageEditing,
    supportsSessionForking,
    supportsSideQuestions,
    supportsSteering,
    supportsContextClearing,
  } = useChatProviderState({
    selectedSession,
    selectedProject,
    newSessionTrigger,
    currentSessionId,
  });

  // Brand-new conversation: the composer allocated a stable session id via
  // the session gateway before the first send. Record it locally and put it
  // in the URL — this id never changes again, so there is no later handoff.
  const handleSessionEstablished = useCallback<NonNullable<ChatInterfaceProps['onSessionEstablished']>>((sessionId, context) => {
    seedSessionSelection({
      provider: context.provider,
      sessionId,
      selection: context.selection,
      projectPath: context.project.fullPath,
      newSessionTrigger: context.newSessionTrigger,
    });
    setCurrentSessionId(sessionId);
    onSessionEstablished?.(sessionId, context);
    onNavigateToSession?.(sessionId);
  }, [seedSessionSelection, setCurrentSessionId, onSessionEstablished, onNavigateToSession]);

  /**
   * Clears the open session's context: the conversation stays on screen, with
   * a divider where the clear happened, and the next message starts fresh.
   */
  const handleClearContext = useCallback(async () => {
    const sessionId = selectedSession?.id || currentSessionId;
    if (routeSessionId && routeSessionId !== sessionId) return;
    if (!supportsContextClearing) {
      addMessage({ type: 'assistant', content: t('misc.clearContextUnsupported'), timestamp: Date.now() });
      return;
    }
    // A chat that has not sent its first message has no context yet.
    if (!sessionId) {
      addMessage({ type: 'assistant', content: t('misc.clearContextEmpty'), timestamp: Date.now() });
      return;
    }

    try {
      const response = await api.clearSessionContext(sessionId);
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(readApiErrorMessage(payload) ?? `HTTP ${response.status}`);
      }
      if (!payload?.data?.cleared) {
        addMessage({ type: 'assistant', content: t('misc.clearContextEmpty'), timestamp: Date.now() });
        return;
      }
      // The counter described the context that was just left behind.
      setTokenBudget(null);
      // Brings in the divider the server now ends the history with.
      await requestLatestMessages(sessionId, true);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addMessage({ type: 'error', content: t('misc.clearContextFailed', { message }), timestamp: Date.now() });
    }
  }, [addMessage, currentSessionId, requestLatestMessages, routeSessionId, selectedSession?.id, setTokenBudget, supportsContextClearing, t]);


  const {
    input,
    setInput,
    submitDraftAction,
    textareaRef,
    inputHighlightRef,
    isTextareaExpanded,
    filteredCommands,
    frequentCommands,
    commandQuery,
    showCommandMenu,
    selectedCommandIndex,
    resetCommandMenuState,
    handleCommandSelect,
    handleToggleCommandMenu,
    showFileDropdown,
    filteredFiles,
    selectedFileIndex,
    renderInputWithMentions,
    selectFile,
    attachedFiles,
    setAttachedFiles,
    attachmentRejections,
    dismissAttachmentRejections,
    resuming,
    resumeFailed,
    dismissResumeFailed,
    terminalNotice,
    dismissTerminalNotice,
    getRootProps,
    getInputProps,
    isDragActive,
    openAttachmentPicker,
    handleSubmit,
    handleSendMenuChoice,
    sendAnswer,
    backgroundSendPrompt,
    resolveBackgroundSendPrompt,
    queuedDraft,
    editQueuedDraft,
    deleteQueuedDraft,
    pendingSteers,
    handleSteerOutcome,
    handleVoiceTranscript,
    handleInputChange,
    handleKeyDown,
    handlePaste,
    handleTextareaClick,
    handleTextareaInput,
    syncInputOverlayScroll,
    handleClearInput,
    handleAbortSession,
    handlePermissionDecision,
    handleGrantToolPermission,
    handleInputFocusChange,
    isInputFocused,
    commandModalPayload,
    closeCommandModal,
    showCostModal,
    editingAnchorId,
    beginEditMessage,
    cancelEditMessage,
  } = useChatComposerState({
    selectedProject,
    selectedSession,
    currentSessionId,
    newSessionTrigger,
    provider,
    permissionMode,
    cyclePermissionMode,
    currentProviderModel,
    currentProviderEffort,
    isLoading: isProcessing,
    processingSessions,
    canAbortSession,
    tokenBudget,
    sendMessage,
    isConnected,
    sendByCtrlEnter,
    terminalInput,
    newSessionTerminal,
    supportsSteering,
    onSessionProcessing,
    onSessionEstablished: handleSessionEstablished,
    onFileOpen,
    onShowSettings,
    onClearContext: handleClearContext,
    scrollToBottom,
    addMessage,
    setIsUserScrolledUp,
    setPendingPermissionRequests,
    resolvePermissionModeForProvider,
    supportsSideQuestions,
    routeSessionId,
  });

  // On WebSocket reconnect, request a bounded persisted-tail sync (deferred
  // while Chat is hidden), then re-subscribe — the
  // `chat_subscribed` ack restores or clears the activity indicator, replays
  // missed live events, and re-attaches a still-running stream to this socket.
  const handleWebSocketReconnect = useCallback(async () => {
    // A subagent view re-reads its own transcript (see its effect above) and has no live stream to rejoin.
    if (!selectedProject || !selectedSession || subagentKey) return;
    await requestLatestMessages(selectedSession.id, isActive);
    statusCheckSentAtRef.current.set(selectedSession.id, Date.now());
    sendMessage({
      type: 'chat.subscribe',
      sessions: [{
        sessionId: selectedSession.id,
        lastSeq: lastSeqRef.current.get(selectedSession.id) ?? 0,
      }],
    });
  }, [isActive, requestLatestMessages, selectedProject, selectedSession, sendMessage, subagentKey]);

  // Split view: what the terminal beside the chat (maybe hidden) waits for.
  const {
    attention: terminalAttention,
    report: reportTerminalAttention,
    clear: clearTerminalAttention,
  } = useTerminalAttention({
    sessionId: selectedSession?.id || currentSessionId || null,
    externalMessageUpdate,
  });
  // What the agent does now (thinking, writing, a tool, waiting), from the hooks: an icon below the last message.
  const chatSessionId = parentSessionId ?? currentSessionId ?? null;
  const background = useChatBackground(chatSessionId, selectedProject?.projectId ?? null);
  const hasBackgroundImage = background.image !== null;
  const agentActivity = useSessionActivity(selectedSession?.id || currentSessionId || undefined);

  useChatRealtimeHandlers({
    isActive,
    subscribe,
    provider,
    selectedSession,
    currentSessionId,
    setTokenBudget,
    pendingPermissionRequests,
    setPendingPermissionRequests,
    streamTimerRef,
    lastSeqRef,
    statusCheckSentAtRef,
    onSessionProcessing,
    onSessionIdle,
    onSessionBackground,
    getSessionActivity,
    onWebSocketReconnect: handleWebSocketReconnect,
    requestLatestMessages,
    sessionStore,
    onSteerOutcome: handleSteerOutcome,
    onTerminalAttention: reportTerminalAttention,
  });

  // Lets other modules (the quick settings Commands tab) hand text to the
  // composer: append it after a separating space, then focus the textarea with
  // the caret at the end once React has rendered the new value.
  const insertComposerText = useCallback((text: string) => {
    setInput((previous) => {
      const separator = previous && !/\s$/.test(previous) ? ' ' : '';
      return `${previous}${separator}${text}`;
    });
    window.requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) {
        return;
      }
      textarea.focus();
      const caretPosition = textarea.value.length;
      textarea.setSelectionRange(caretPosition, caretPosition);
    });
  }, [setInput, textareaRef]);

  usePaletteOpsRegister({ insertComposerText });

  // Puts the caret under a quote that was just handed to the composer. The
  // quote may not be in the textarea yet — one taken to a new session arrives
  // with that session's draft, a few renders later — so this waits for it,
  // and gives up rather than focus a composer that never received it.
  const focusComposerAfterQuote = useCallback((quoteBlock: string) => {
    // Focused at once as well, while the tap that asked for the quote is still
    // being handled: a phone only raises its keyboard for a focus made then.
    textareaRef.current?.focus({ preventScroll: true });
    let framesLeft = 30;
    const focusWhenQuoted = () => {
      const textarea = textareaRef.current;
      if (textarea && textarea.value.includes(quoteBlock)) {
        textarea.focus();
        const caretPosition = textarea.value.length;
        textarea.setSelectionRange(caretPosition, caretPosition);
        textarea.scrollTop = textarea.scrollHeight;
        return;
      }
      framesLeft -= 1;
      if (framesLeft > 0) {
        window.requestAnimationFrame(focusWhenQuoted);
      }
    };
    window.requestAnimationFrame(focusWhenQuoted);
  }, [textareaRef]);

  /** Quotes text selected in a reply into this session's composer, ready to be answered. */
  const handleQuoteInReply = useCallback((selectedText: string) => {
    const quoteBlock = buildQuoteBlock(selectedText);
    setInput((previous) => appendQuoteToDraft(previous, quoteBlock));
    focusComposerAfterQuote(quoteBlock);
  }, [focusComposerAfterQuote, setInput]);

  const quoteSourceSessionId = selectedSession?.id || currentSessionId;
  const quoteSourceTitle = selectedSession?.summary || selectedSession?.title;

  /**
   * Opens a new session in this project with the selected text quoted in its
   * composer. The quote is written to the new chat's draft first, so it is
   * what the composer shows when it gets there, and it names this session so
   * the new one can lead back to the reply.
   */
  const handleQuoteInNewSession = useCallback((selectedText: string) => {
    if (!selectedProject || !onStartNewSession) return;
    const quoteBlock = buildQuoteBlock(selectedText, quoteSourceSessionId ? {
      sessionId: quoteSourceSessionId,
      title: quoteSourceTitle || t('quote.untitledSource'),
    } : undefined);
    // An edit of a sent message belongs to the session being left. Kept, it
    // would turn the new session's first send into an edit of a message that
    // session does not have, which the server refuses after the composer has
    // already let go of the text.
    if (editingAnchorId) {
      cancelEditMessage();
    }
    // A chat that has not been sent yet keeps its draft under its project.
    const newChatDraftScope = `project:${selectedProject.projectId}`;
    writeDraftText(newChatDraftScope, appendQuoteToDraft(readDraftText(newChatDraftScope), quoteBlock));
    onStartNewSession(selectedProject);
    focusComposerAfterQuote(quoteBlock);
  }, [
    cancelEditMessage,
    editingAnchorId,
    focusComposerAfterQuote,
    onStartNewSession,
    quoteSourceSessionId,
    quoteSourceTitle,
    selectedProject,
    t,
  ]);

  /**
   * Goes to the reply a quote in a sent message was taken from: a scroll when
   * it was said in this session, a switch to its own session — which scrolls
   * once it has loaded — when the quote names another one.
   */
  const handleOpenQuoteSource = useCallback((reference: QuoteReference, message: ChatMessage) => {
    if (reference.sessionId && reference.sessionId !== quoteSourceSessionId) {
      if (reference.quote) {
        setPendingQuoteJump(reference.sessionId, { quote: reference.quote, quotedAt: message.timestamp });
      }
      onNavigateToSession?.(reference.sessionId);
      return;
    }
    if (reference.quote) {
      revealQuoteSource(reference.quote, message.timestamp);
    }
  }, [onNavigateToSession, quoteSourceSessionId, revealQuoteSource]);

  useEffect(() => {
    return () => {
      resetStreamingState();
    };
  }, [resetStreamingState]);

  /**
   * Branches the conversation into a new session that ends at this message,
   * then opens it. The session being viewed is left exactly as it was.
   */
  const handleForkFromMessage = useCallback(async (message: ChatMessage) => {
    const anchorId = message.transcriptAnchorId;
    const sourceSessionId = selectedSession?.id;
    if (!anchorId || !sourceSessionId) return;

    try {
      const response = await api.forkSession(sourceSessionId, { upToAnchorId: anchorId });
      const payload = await response.json();
      const forkedSessionId = payload?.data?.sessionId;
      if (!response.ok || typeof forkedSessionId !== 'string') {
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      onNavigateToSession?.(forkedSessionId);
    } catch (error) {
      console.error('Error forking session:', error);
    }
  }, [onNavigateToSession, selectedSession?.id]);

  const boundScheduleSessionId = selectedSession?.id || currentSessionId || null;
  const scheduledSessionId = readOnly || (routeSessionId && routeSessionId !== boundScheduleSessionId) ? null : boundScheduleSessionId;
  const { scheduledMessages, schedule: scheduleMessage, cancel: cancelScheduledMessage } =
    useScheduledMessages(scheduledSessionId, subscribe);

  /**
   * Hands the composer's current text to the server to send later, and clears
   * the box as a send would — the message has left the composer either way.
   */
  const handleScheduleMessage = useCallback(async (scheduledFor: Date) => {
    if (!scheduledSessionId || (routeSessionId && routeSessionId !== scheduledSessionId)) return;
    await submitDraftAction(async (content) => Boolean(await scheduleMessage({
      content,
      scheduledFor,
      options: { model: currentProviderModel, effort: currentProviderEffort, permissionMode },
    })));
  }, [currentProviderEffort, currentProviderModel, permissionMode, routeSessionId, scheduledSessionId, scheduleMessage, submitDraftAction]);

  // The workspace header sits outside the chat and shows the session's token
  // total, so the chat publishes it as the transcript loads or changes (a
  // session run in the terminal reloads its file, which lands here too). A
  // subagent view publishes nothing: the header shows the parent session's.
  // The server sums the whole transcript and sends it with every history page,
  // so a long session still shows its full total while only its tail is loaded;
  // the loaded messages stand in until a page has reported it.
  const tokenTotalSessionId = subagentKey ? null : selectedSession?.id ?? null;
  const serverSessionTokens = tokenTotalSessionId ? sessionStore.getSessionSlot(tokenTotalSessionId)?.sessionTokens : undefined;
  useEffect(() => {
    if (tokenTotalSessionId) {
      publishSessionTokens(
        tokenTotalSessionId,
        messageTokenCounts({ responseUsage: serverSessionTokens }) ?? sumSessionTokens(chatMessages),
      );
    }
  }, [chatMessages, serverSessionTokens, tokenTotalSessionId]);
  useEffect(() => {
    if (!tokenTotalSessionId) return undefined;
    return () => publishSessionTokens(tokenTotalSessionId, null);
  }, [tokenTotalSessionId]);

  // The header and the sidebar show how long the session's prompt cache lasts.
  // The server reads it from the transcript and sends it with every history
  // page, so a new response (read again as the transcript changes) restarts it.
  // While the agent works every request renews the cache, so the ring stays full.
  const sessionCache = tokenTotalSessionId ? sessionStore.getSessionSlot(tokenTotalSessionId)?.cache : undefined;
  const agentIsWorking = agentActivity.activity === 'thinking' || agentActivity.activity === 'writing' || agentActivity.activity === 'tool';
  useSessionCachePublication(tokenTotalSessionId, sessionCache, agentIsWorking);

  // The header also names the model the session is on: the latest assistant
  // row of the loaded history says which one answered last.
  const latestSessionModel = useMemo(() => {
    for (let index = chatMessages.length - 1; index >= 0; index -= 1) {
      const model = chatMessages[index].model?.trim();
      if (model) return model;
    }
    return null;
  }, [chatMessages]);
  useEffect(() => {
    if (tokenTotalSessionId) {
      publishSessionModel(tokenTotalSessionId, latestSessionModel);
    }
  }, [latestSessionModel, tokenTotalSessionId]);
  useEffect(() => {
    if (!tokenTotalSessionId) return undefined;
    return () => publishSessionModel(tokenTotalSessionId, null);
  }, [tokenTotalSessionId]);

  // Subagent view: the transcript is read again whenever the server reports
  // that this subagent's file changed (or the socket came back, having missed
  // such frames). Reads that overlap collapse into one more read afterwards.
  const { subagents: parentSubagents } = useSessionSubagents(parentSessionId ?? '', Boolean(subagentKey));
  useEffect(() => {
    if (!subagentKey || !parentSessionId || !readOnlyAgentId) return undefined;
    let cancelled = false;
    let reading = false;
    let again = false;
    const reload = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        do {
          again = false;
          await sessionStore.fetchFromServer(subagentKey, { offset: 0 });
        } while (again && !cancelled);
      } catch (error) {
        // A failed re-read keeps what is shown; the next update reads again.
        console.error('[ChatInterface] subagent transcript reload failed:', error);
      } finally {
        reading = false;
      }
    };
    const unsubscribe = subscribe((event) => {
      if (event.kind === 'websocket_reconnected') {
        void reload();
        return;
      }
      if (event.kind !== 'subagents_updated' || event.agentId !== readOnlyAgentId) return;
      if ((event.sessionId ?? event.providerSessionId) !== parentSessionId) return;
      void reload();
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [parentSessionId, readOnlyAgentId, sessionStore, subagentKey, subscribe]);
  // The main session's terminal questions are answered there: here a banner says one waits.
  const parentQuestionCount = useParentSessionQuestions(subscribe, subagentKey ? parentSessionId : null);
  const subagentInfo = parentSubagents.find((subagent) => subagent.agentId === readOnlyAgentId);
  const subagentLabel = subagentInfo?.description || subagentInfo?.subagentType || readOnlyAgentId || '';

  const permissionContextValue = useMemo(() => ({
    pendingPermissionRequests,
    handlePermissionDecision,
  }), [pendingPermissionRequests, handlePermissionDecision]);

  // Lets markdown image paths in the transcript resolve against this project.
  const markdownWorkspaceValue = useMemo(() => ({
    projectId: selectedProject?.projectId ?? null,
  }), [selectedProject?.projectId]);

  // Lets a workflow card fetch its agents' timelines for this session.
  const transcriptSessionValue = useMemo(() => ({ sessionId: currentSessionId }), [currentSessionId]);

  // A composer pick becomes the default for new chats and, when a session is
  // open, is recorded against that session so reopening it restores this model.
  // The empty state picks for any provider, the composer for its own. Either
  // pick also replaces the model a new chat takes from its project.
  const pickProviderModel = useCallback((targetProvider: LLMProvider, model: string) => {
    selectProviderModel(targetProvider, model)
      .catch((error) => console.error('Error changing the model:', error));
  }, [selectProviderModel]);
  const handleSelectComposerModel = useCallback((model: string) => {
    pickProviderModel(provider, model);
  }, [pickProviderModel, provider]);

  const handleSelectComposerEffort = useCallback(async (effort: string) => {
    try {
      await selectProviderEffort(provider, effort);
    } catch (error) {
      console.error('Error changing the active session reasoning effort:', error);
    }
  }, [provider, selectProviderEffort]);

  // Mirrors ChatComposer's own visibility check so the message pane can
  // reserve enough bottom space to keep the floating status tab from
  // overlapping the last message.
  // What the hidden terminal asks, for the card above the composer.
  const terminalBridge = terminalInput?.bridge ?? newSessionTerminal?.bridge ?? null;
  const { dialog: terminalDialog, answer: answerTerminalDialog } = useTerminalDialog(terminalBridge);
  const shownTerminalDialog = useUncoveredTerminalDialog(terminalDialog, {
    hasCard: pendingPermissionRequests.length > 0,
    // Only the hooks tell what the agent is doing.
    hooksReport: agentActivity.activity !== 'idle',
  });
  // Claude's text as soon as the terminal shows it: the transcript can be a minute behind.
  const liveText = useTerminalLiveText(terminalBridge, chatMessages);
  useEffect(() => {
    if (liveText && !isUserScrolledUp) scrollToBottom();
  }, [isUserScrolledUp, liveText, scrollToBottom]);
  // The running tool call as the transcript shows it, else the phase the terminal's hooks report.
  const runningOperation = useMemo<RunningOperation | null>(() => {
    const operation = findRunningOperation(chatMessages);
    const { activity, toolName, since } = agentActivity;
    if (operation || activity === 'idle') return operation;
    const name = activity === 'tool' ? toolName ?? t('agentActivity.toolUnknown') : t(`agentActivity.${activity}`);
    return { toolName: name, detail: '', since };
  }, [agentActivity, chatMessages, t]);
  const isQuestionPending = pendingPermissionRequests.some((request) => request.toolName === 'AskUserQuestion');
  const recentImages = useMemo(() => (isQuestionPending ? findRecentImagePaths(chatMessages) : []), [chatMessages, isQuestionPending]);
  const closingQuestion = useMemo(() => findClosingQuestion(chatMessages), [chatMessages]);
  const attentionTarget = terminalAttentionTarget(terminalAttention, pendingPermissionRequests, closingQuestion !== null);
  // The button asks first: unlike a typed `/clear`, a click can be a slip.
  const handleClearContextClick = () => {
    if (!window.confirm(t('misc.clearContextConfirm'))) return;
    // With a terminal, Claude there holds the context: only its own /clear empties it, and the chat follows.
    void (terminalInput ? sendAnswer('/clear') : handleClearContext());
  };
  // Claude's turn ended with a question whose answers are clear: they are buttons above the composer.
  const [dismissedQuestionId, setDismissedQuestionId] = useState<string | null>(null);
  const isTurnOver = !isProcessing && agentActivity.activity === 'idle';
  const openQuestion = useMemo(
    () => (isTurnOver && !readOnly && !editingAnchorId ? readOpenQuestion(chatMessages) : null),
    [chatMessages, editingAnchorId, isTurnOver, readOnly],
  );
  const isQuestionCardShown = openQuestion !== null && openQuestion.id !== dismissedQuestionId
    && !terminalDialog && pendingPermissionRequests.length === 0;
  // To the question itself, ready to answer: the end of the chat can already be on screen.
  const showOpenQuestion = useCallback(() => {
    textareaRef.current?.focus({ preventScroll: true });
    if (closingQuestion && scrollContainerRef.current) revealQuestion(scrollContainerRef.current, closingQuestion.message.timestamp);
  }, [closingQuestion, scrollContainerRef, textareaRef]);
  const taskProgress = useMemo(() => findTaskProgress(chatMessages), [chatMessages]);
  const sendToBackground = useCallback(() => {
    const bridge = terminalInput?.bridge;
    if (!bridge || bridge.send(SEND_TO_BACKGROUND_KEY)) return;
    // The terminal is being reattached: the key goes as soon as it is there, instead of being lost.
    void bridge.ensureReady().then((isReady) => { if (isReady) bridge.send(SEND_TO_BACKGROUND_KEY); });
  }, [terminalInput]);
  const backgroundableToolId = provider === 'claude' && terminalInput
    // Without the terminal's hooks nothing says that a turn runs: a live terminal and a call without a result do.
    && (isProcessing || terminalInput.bridge.isReady()) && BACKGROUND_TOOLS.test(runningOperation?.toolName ?? '')
    ? runningOperation?.toolId
    : undefined;
  const runningTool = useMemo(
    () => (backgroundableToolId ? { toolId: backgroundableToolId, sendToBackground } : null),
    [backgroundableToolId, sendToBackground],
  );
  const viewedSessionId = selectedSession?.id || currentSessionId || null;
  const runningSubagents = useRunningSubagents(provider === 'claude' && !readOnly ? viewedSessionId : null, Boolean(sessionActivity));

  const selectedProviderLabel =
    provider === 'cursor'
      ? t('messageTypes.cursor')
      : provider === 'codex'
        ? t('messageTypes.codex')
        : provider === 'opencode'
            ? t('messageTypes.opencode', { defaultValue: 'OpenCode' })
          : t('messageTypes.claude');

  /**
   * The model menu's other agent moves this session to it. The agent it
   * leaves is asked for a handoff first, as an ordinary turn the person can
   * read; once that turn ends, the session's context is cleared, it changes
   * agent, and the server keeps the handoff to put in front of the next
   * prompt the person sends. Nothing is sent to the new agent until then.
   */
  const agentSwitchRef = useRef<{
    sessionId: string;
    provider: LLMProvider;
    model: string;
    prompt: string;
    sawRun: boolean;
  } | null>(null);

  const completeAgentSwitch = useCallback(async (
    sessionId: string,
    targetProvider: LLMProvider,
    model: string,
    handoff: string | null,
    handoffFromTranscript = false,
  ) => {
    const agent = AGENT_DISPLAY_NAMES[targetProvider];
    try {
      const response = await api.switchSessionAgent(sessionId, { provider: targetProvider, model, handoff, handoffFromTranscript });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(readApiErrorMessage(payload) ?? `HTTP ${response.status}`);
      }
      setStoredProviderModel(targetProvider, model);
      setProvider(targetProvider);
      writeSelectedProvider(targetProvider);
      // The counter described the context that was just left behind.
      setTokenBudget(null);
      // Brings in the divider the server now ends the history with.
      await requestLatestMessages(sessionId, true);
      addMessage({
        type: 'assistant',
        content: handoffFromTranscript
          ? t('agentSwitch.readyFromTranscript', { agent, defaultValue: 'The previous agent could not write the handoff. This session now runs on {{agent}}, which will read the conversation so far when you send your next message.' })
          : payload?.data?.hasHandoff
          ? t('agentSwitch.readyWithHandoff', { agent, defaultValue: 'This session now runs on {{agent}}. The handoff will be put in front of your next message.' })
          : t('agentSwitch.ready', { agent, defaultValue: 'This session now runs on {{agent}}.' }),
        timestamp: Date.now(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      addMessage({ type: 'error', content: t('agentSwitch.failed', { agent, message, defaultValue: 'Could not move the session to {{agent}}: {{message}}' }), timestamp: Date.now() });
    }
  }, [addMessage, requestLatestMessages, setProvider, setStoredProviderModel, setTokenBudget, t]);

  const handleSwitchAgent = useCallback(async (targetProvider: LLMProvider, model: string) => {
    const sessionId = selectedSession?.id || currentSessionId;
    if (!sessionId || agentSwitchRef.current) return;
    const agent = AGENT_DISPLAY_NAMES[targetProvider];
    if (isProcessing) {
      addMessage({ type: 'assistant', content: t('agentSwitch.busy', { defaultValue: 'Wait for the answer to finish, or stop it, before changing agent.' }), timestamp: Date.now() });
      return;
    }
    // Only what was said since the last clear is in the context the handoff describes.
    const lastClear = chatMessages.reduce((found, message, index) => (message.contextCleared ? index : found), -1);
    const hasConversation = chatMessages.slice(lastClear + 1).some(isSpokenReply);
    // An agent whose last word was that its limit is reached cannot write a
    // handoff: the person is told now, and the new agent reads the transcript.
    const isOutOfTokens = hasConversation && endsWithLimitNotice(chatMessages, lastClear + 1);
    const confirmText = isOutOfTokens
      ? t('agentSwitch.confirmOutOfTokens', {
        from: AGENT_DISPLAY_NAMES[provider],
        agent,
        defaultValue: '{{from}} has run out of tokens, so it cannot write the handoff. Move this session to {{agent}}? {{agent}} will read the conversation so far when you send your next message.',
      })
      : t('agentSwitch.confirm', { agent, defaultValue: 'Move this session to {{agent}}?' });
    if (!window.confirm(confirmText)) return;
    if (editingAnchorId) {
      cancelEditMessage();
    }

    if (!hasConversation || isOutOfTokens) {
      await completeAgentSwitch(sessionId, targetProvider, model, null, isOutOfTokens);
      return;
    }

    const pending = {
      sessionId,
      provider: targetProvider,
      model,
      prompt: t('agentSwitch.handoffPrompt', { agent, defaultValue: 'This conversation is moving to {{agent}}, which will see none of it. Write a complete handoff for it: the goal, where things stand, the decisions taken, the files involved, what is left to do and the next steps. Do not use tools or change anything: reply with the handoff text only.' }),
      sawRun: false,
    };
    agentSwitchRef.current = pending;
    // A send that never starts a turn must not hold the menu forever.
    setTimeout(() => {
      if (agentSwitchRef.current === pending && !pending.sawRun) {
        agentSwitchRef.current = null;
      }
    }, 15_000);
    await sendAnswer(pending.prompt);
  }, [addMessage, cancelEditMessage, chatMessages, completeAgentSwitch, currentSessionId, editingAnchorId, isProcessing, provider, selectedSession?.id, sendAnswer, t]);

  // Waits for the handoff turn to end, then takes its reply and moves the session.
  useEffect(() => {
    const pending = agentSwitchRef.current;
    if (!pending) return;
    if ((selectedSession?.id || currentSessionId) !== pending.sessionId) {
      agentSwitchRef.current = null;
      return;
    }
    if (isProcessing) {
      pending.sawRun = true;
      return;
    }
    if (!pending.sawRun) return;
    agentSwitchRef.current = null;

    // No handoff (an error, an empty turn, or only a notice that the agent's
    // limit is reached): the new agent reads the transcript itself instead.
    const handoff = readHandoffReply(chatMessages, pending.prompt);
    void completeAgentSwitch(pending.sessionId, pending.provider, pending.model, handoff, handoff === null);
  }, [addMessage, chatMessages, completeAgentSwitch, currentSessionId, isProcessing, selectedSession?.id, t]);

  // Only Claude and Codex are offered: they are the agents a session here is
  // usually moved between, and each keeps the other's menu short.
  const otherProviderModels = useMemo(() => {
    if (readOnly || !(selectedSession?.id || currentSessionId)) return undefined;
    const offered: LLMProvider[] = ['claude', 'codex'];
    return offered.flatMap((other) => {
      const options = providerModelCatalog?.[other]?.OPTIONS ?? [];
      return other !== provider && options.length > 0 ? [{ provider: other, name: AGENT_DISPLAY_NAMES[other], options }] : [];
    });
  }, [currentSessionId, provider, providerModelCatalog, readOnly, selectedSession?.id]);

  if (!selectedProject) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="text-center text-muted-foreground">
          <p className="text-sm">
            {t('projectSelection.startChatWithProvider', {
              provider: selectedProviderLabel,
              defaultValue: 'Select a project to start chatting with {{provider}}',
            })}
          </p>
        </div>
      </div>
    );
  }


  const dismissOpenQuestion = () => {
    setDismissedQuestionId(openQuestion?.id ?? null);
    // The same question must not come back as the notice.
    clearTerminalAttention();
  };

  return (
    <MobileChatContext.Provider value={isMobile}>
    <PermissionContext.Provider value={permissionContextValue}>
      <div className="flex h-full min-h-0">
      <ChatProperties sessionId={chatSessionId} projectId={selectedProject?.projectId ?? null}>
      <div className={cn('flex h-full min-h-0 min-w-0 flex-1 flex-col', hasBackgroundImage && 'relative isolate')}>
        {hasBackgroundImage && <ChatBackground background={background} />}
        {readOnly && (
          <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 truncate font-medium" title={subagentLabel}>
                {`${t('subagentView.title', { defaultValue: 'Subagent' })} · ${subagentLabel}`}
              </span>
              {/* Which model the subagent runs on, always beside its name. */}
              <ModelBadge model={subagentInfo?.model} data-subagent-model="" />
            </span>
            <button
              type="button"
              className="shrink-0 rounded-md px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => { if (parentSessionId) onNavigateToSession?.(parentSessionId); }}
            >
              {t('subagentView.backToSession', { defaultValue: 'Back to session' })}
            </button>
          </div>
        )}
        {readOnly && parentQuestionCount > 0 && (
          <div className="flex-shrink-0 pt-3">
            <ParentQuestionNotice onOpenParent={() => { if (parentSessionId) onNavigateToSession?.(parentSessionId); }} />
          </div>
        )}
        <MarkdownWorkspaceContext.Provider value={markdownWorkspaceValue}>
          <TranscriptSessionContext.Provider value={transcriptSessionValue}>
            <RunningToolContext.Provider value={runningTool}>
            <ChatMessagesPane
              scrollContainerRef={scrollContainerRef}
              // Not redundant with the `scroll` listener. A first page is 20 rows,
              // tool results fold into their calls, and the "load earlier" link is
              // hidden while more pages exist — so a short transcript is often not
              // scrollable at all and never emits `scroll`. Wheel and touch are
              // then the only way to reach the top pager or the "load all" overlay.
              onWheel={handleScroll}
              onTouchMove={handleScroll}
              isLoadingSessionMessages={isLoadingSessionMessages}
              isProcessing={isProcessing}
              chatMessages={chatMessages}
              selectedSession={selectedSession}
              currentSessionId={currentSessionId}
              provider={provider}
              setProvider={setProvider}
              textareaRef={textareaRef}
              providerModels={providerModels}
              setProviderModel={pickProviderModel}
              providerModelCatalog={providerModelCatalog}
              providerModelActions={providerModelActions}
              providerModelsLoading={providerModelsLoading}
              tasksEnabled={tasksEnabled}
              isTaskMasterInstalled={isTaskMasterInstalled}
              onShowAllTasks={onShowAllTasks}
              setInput={setInput}
              isLoadingMoreMessages={isLoadingMoreMessages}
              hasMoreMessages={hasMoreMessages}
              onShowEarlierConversation={showEarlierConversation}
              totalMessages={totalMessages}
              sessionMessagesCount={chatMessages.length}
              visibleMessageCount={visibleMessageCount}
              visibleMessages={visibleMessages}
              liveText={liveText}
              loadEarlierMessages={loadEarlierMessages}
              revealMessage={revealMessage}
              backgroundTasks={sessionActivity?.tasks}
              sendMessage={sendMessage}
              loadAllMessages={loadAllMessages}
              allMessagesLoaded={allMessagesLoaded}
              isLoadingAllMessages={isLoadingAllMessages}
              loadAllJustFinished={loadAllJustFinished}
              showLoadAllOverlay={showLoadAllOverlay}
              createDiff={createDiff}
              onFileOpen={onFileOpen}
              onShowSettings={onShowSettings}
              onGrantToolPermission={handleGrantToolPermission}
              showRawParameters={showRawParameters}
              showThinking={showThinking}
              selectedProject={selectedProject}
              // Editing replaces the turn and everything after it, so it is only
              // offered when the session is idle — a half-truncated transcript with
              // a live stream writing into it is not recoverable.
              onEditMessage={!readOnly && supportsMessageEditing && !isProcessing ? beginEditMessage : undefined}
              onForkFromMessage={!readOnly && supportsSessionForking ? handleForkFromMessage : undefined}
              onLoadFullTranscript={loadFullTranscript}
              onQuoteInReply={handleQuoteInReply}
              onQuoteInNewSession={!readOnly && onStartNewSession ? handleQuoteInNewSession : undefined}
              onOpenQuoteSource={handleOpenQuoteSource}
              hideSideQuestions={sideQuestionsInPanel}
            />
            </RunningToolContext.Provider>
          </TranscriptSessionContext.Provider>
        </MarkdownWorkspaceContext.Provider>

        <div className="relative flex-shrink-0">
          {isMobile && isUserScrolledUp && chatMessages.length > 0 && !isQuestionCardShown && (
            // A row of its own, where it covers no text, and above the activity tab while there is one.
            <div className={cn('flex justify-center border-t border-border/50', (sessionActivity || runningSubagents.length > 0) && 'mb-8')}>
              <button
                type="button"
                onClick={scrollToBottomAndReset}
                className="flex h-11 w-full items-center justify-center gap-2 text-sm text-muted-foreground active:bg-accent"
              >
                <ArrowDownIcon className="h-4 w-4" aria-hidden />
                {t('input.scrollToBottom')}
              </button>
            </div>
          )}
          {!isMobile && isUserScrolledUp && chatMessages.length > 0 && (
            <div className="pointer-events-none absolute -top-11 left-0 right-0 z-20 flex justify-center">
              <button
                type="button"
                onClick={scrollToBottomAndReset}
                aria-label={t('input.scrollToBottom', { defaultValue: 'Scroll to bottom' })}
                className="pointer-events-auto flex h-8 w-8 items-center justify-center rounded-full border border-border/50 bg-card text-muted-foreground shadow-sm transition-all duration-200 hover:bg-accent hover:text-foreground"
                title={t('input.scrollToBottom', { defaultValue: 'Scroll to bottom' })}
              >
                <ArrowDownIcon className="h-4 w-4" aria-hidden />
              </button>
            </div>
          )}

          {/* A subagent's view has no composer, whose status line says this everywhere else. */}
          {readOnly && agentActivity.activity !== 'idle' && (
            <div className="chat-content-width mx-auto px-2 pb-2 sm:px-4">
              <AgentActivityIcon
                activity={agentActivity.activity}
                toolName={agentActivity.toolName}
                since={agentActivity.since}
                showLabel
              />
            </div>
          )}
          {!readOnly && shownTerminalDialog && (
            <div className="chat-content-width mx-auto px-2 sm:px-4">
              <TerminalDialogCard
                key={shownTerminalDialog.id}
                dialog={shownTerminalDialog}
                onAnswer={answerTerminalDialog}
                onShowShell={onShowShell}
              />
            </div>
          )}
          {isQuestionCardShown && (
            <div className="chat-content-width mx-auto px-2 sm:px-4">
              {isMobile ? (
                <MobileOpenQuestion
                  key={openQuestion.id}
                  question={openQuestion}
                  onAnswer={sendAnswer}
                  onDismiss={dismissOpenQuestion}
                  scrollContainerRef={scrollContainerRef}
                  isInputFocused={isInputFocused}
                  onScrollToBottom={scrollToBottomAndReset}
                />
              ) : (
                <OpenQuestionCard key={openQuestion.id} question={openQuestion} onAnswer={sendAnswer} onDismiss={dismissOpenQuestion} />
              )}
            </div>
          )}
          {!readOnly && !shownTerminalDialog && attentionTarget && terminalAttention
            && !(attentionTarget === 'chat' && openQuestion) && (
            <div className="chat-content-width mx-auto px-2 sm:px-4">
              <TerminalAttentionNotice
                attention={terminalAttention}
                question={attentionTarget === 'chat' ? closingQuestion?.text : undefined}
                onShowQuestion={attentionTarget === 'chat' ? showOpenQuestion : undefined}
                onShowShell={onShowShell}
                onDismiss={clearTerminalAttention}
              />
            </div>
          )}
          {!readOnly && (resuming || resumeFailed) && (
            <div className="chat-content-width mx-auto px-2 sm:px-4">
              <div
                role={resumeFailed ? 'alert' : 'status'}
                className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card px-3 py-2 text-sm text-muted-foreground"
              >
                <span>{resumeFailed ? t('resumeFailed') : t('resumingSession')}</span>
                {resumeFailed && (
                  <span className="flex shrink-0 gap-2">
                    {onShowShell && (
                      <button
                        type="button"
                        className="rounded-md px-2 py-1 font-medium text-foreground hover:bg-accent"
                        onClick={() => {
                          dismissResumeFailed();
                          onShowShell();
                        }}
                      >
                        {t('openTerminal')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="rounded-md px-2 py-1 hover:bg-accent"
                      onClick={dismissResumeFailed}
                    >
                      {t('terminalHooks.dismiss')}
                    </button>
                  </span>
                )}
              </div>
            </div>
          )}
          {!readOnly && provider === 'claude' && <BypassPermissionsNotice sessionId={selectedSession?.id || currentSessionId || null} />}
          {!readOnly && provider === 'claude' && !selectedSession && !currentSessionId && (
            <div className="chat-content-width mx-auto mb-2 px-2 sm:px-4">
              <CodeModeToggle />
            </div>
          )}
          {!readOnly && <MissingCliNotice provider={provider} />}
          {!readOnly && provider === 'claude' && <ChromeTaskNotice sessionId={selectedSession?.id || currentSessionId || null} />}
          {!readOnly && terminalNotice && (
            <div className="chat-content-width mx-auto px-2 sm:px-4">
              <div
                role="alert"
                className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
              >
                <span>{terminalNotice === 'tui-dialog' ? t('terminalNotice.tuiDialog') : t('terminalNotice.deliveryUnknown')}</span>
                <span className="flex shrink-0 gap-2">
                  {onShowShell && (
                    <button
                      type="button"
                      className="rounded-md px-2 py-1 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
                      onClick={() => {
                        dismissTerminalNotice();
                        onShowShell();
                      }}
                    >
                      {t('openTerminal')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 hover:bg-amber-100 dark:hover:bg-amber-900/50"
                    onClick={dismissTerminalNotice}
                  >
                    {t('terminalHooks.dismiss')}
                  </button>
                </span>
              </div>
            </div>
          )}
          {!readOnly && provider === 'claude' && <TerminalModsBands bridge={terminalBridge} />}
          {!readOnly && (
          <TranscriptSessionContext.Provider value={transcriptSessionValue}>
          <RecentImagesContext.Provider value={recentImages}>
          <ChatComposer
          onShowShell={onShowShell}
          pendingPermissionRequests={pendingPermissionRequests}
          handlePermissionDecision={handlePermissionDecision}
          handleGrantToolPermission={handleGrantToolPermission}
          activity={sessionActivity}
          runningSubagents={runningSubagents}
          isLoading={isProcessing}
          onAbortSession={handleAbortSession}
          canAbortSession={canAbortSession || (isProcessing && Boolean(terminalInput))}
          permissionMode={permissionMode}
          availablePermissionModes={availablePermissionModes}
          onSelectPermissionMode={selectPermissionMode}
          providerLabel={selectedProviderLabel}
          effort={currentProviderEffort}
          availableEffortOptions={currentProviderEffortOptions}
          onSelectEffort={handleSelectComposerEffort}
          model={currentProviderModel}
          availableModelOptions={currentProviderModelOptions}
          onSelectModel={handleSelectComposerModel}
          modelsLoading={providerModelsLoading}
          otherProviderModels={otherProviderModels}
          onSelectOtherProviderModel={(target, model) => void handleSwitchAgent(target, model)}
          tokenBudget={tokenBudget}
          onShowTokenUsage={showCostModal}
          onClearContext={supportsContextClearing && (currentSessionId || selectedSession?.id) ? handleClearContextClick : undefined}
          isEditingSentMessage={Boolean(editingAnchorId)}
          onCancelEditMessage={cancelEditMessage}
          scheduledMessages={scheduledMessages}
          onScheduleMessage={handleScheduleMessage}
          onCancelScheduledMessage={cancelScheduledMessage}
          onToggleCommandMenu={handleToggleCommandMenu}
          hasInput={Boolean(input.trim())}
          onClearInput={handleClearInput}
          onSubmit={handleSubmit}
          isDragActive={isDragActive}
          queuedDraft={queuedDraft}
          backgroundSendPrompt={backgroundSendPrompt}
          onResolveBackgroundSendPrompt={resolveBackgroundSendPrompt}
          onEditQueuedDraft={editQueuedDraft}
          onDeleteQueuedDraft={deleteQueuedDraft}
          onSendMenuChoice={handleSendMenuChoice}
          supportsSteering={supportsSteering}
          pendingSteers={pendingSteers}
          attachedFiles={attachedFiles}
          runningOperation={runningOperation}
          taskProgress={taskProgress}
          sessionId={tokenTotalSessionId ?? undefined}
          turn={readSessionTurn(tokenTotalSessionId ? sessionStore.getSessionSlot(tokenTotalSessionId) : undefined)}
          codeModeSessionId={provider === 'claude' ? selectedSession?.id ?? currentSessionId ?? undefined : undefined}
          onReplaceAttachment={(index, edited) =>
            setAttachedFiles((previous) =>
              previous.map((file, currentIndex) => (currentIndex === index ? edited : file)),
            )
          }
          onRemoveAttachment={(index) =>
            setAttachedFiles((previous) =>
              previous.filter((_, currentIndex) => currentIndex !== index),
            )
          }
          attachmentRejections={attachmentRejections}
          onDismissAttachmentRejections={dismissAttachmentRejections}
          showFileDropdown={showFileDropdown}
          filteredFiles={filteredFiles}
          selectedFileIndex={selectedFileIndex}
          onSelectFile={selectFile}
          filteredCommands={filteredCommands}
          selectedCommandIndex={selectedCommandIndex}
          onCommandSelect={handleCommandSelect}
          onCloseCommandMenu={resetCommandMenuState}
          isCommandMenuOpen={showCommandMenu}
          frequentCommands={commandQuery ? [] : frequentCommands}
          getRootProps={getRootProps as (...args: unknown[]) => Record<string, unknown>}
          getInputProps={getInputProps as (...args: unknown[]) => Record<string, unknown>}
          openAttachmentPicker={openAttachmentPicker}
          inputHighlightRef={inputHighlightRef}
          renderInputWithMentions={renderInputWithMentions}
          textareaRef={textareaRef}
          input={input}
          onVoiceTranscript={handleVoiceTranscript}
          onInputChange={handleInputChange}
          onInsertText={insertComposerText}
          onTextareaClick={handleTextareaClick}
          onTextareaKeyDown={handleKeyDown}
          onTextareaPaste={handlePaste}
          onTextareaScrollSync={syncInputOverlayScroll}
          onTextareaInput={handleTextareaInput}
          isInputFocused={isInputFocused}
          onInputFocusChange={handleInputFocusChange}
          placeholder={t('input.placeholder', { provider: selectedProviderLabel })}
          isTextareaExpanded={isTextareaExpanded}
          sendByCtrlEnter={sendByCtrlEnter}
          supportsSideQuestions={supportsSideQuestions}
          isSideChatOpen={isSideChatOpen}
          onToggleSideChat={onToggleSideChat}
        />
          </RecentImagesContext.Provider>
          </TranscriptSessionContext.Provider>
          )}
        </div>
      </div>
      </ChatProperties>
      {!readOnly && provider === 'claude' && <TerminalModsPane bridge={terminalBridge} />}
      </div>

      <CommandResultModal
        payload={commandModalPayload}
        contextUsage={tokenBudget}
        sessionId={tokenTotalSessionId}
        onClose={closeCommandModal}
        providerModelCatalog={providerModelCatalog}
        providerModelActions={providerModelActions}
        activeProvider={provider}
        activeProviderModel={currentProviderModel}
        savesPickOnSession={savesPickOnSession}
        onSelectProviderModel={selectProviderModel}
      />
    </PermissionContext.Provider>
    </MobileChatContext.Provider>
  );
}

export default React.memo(ChatInterface);
