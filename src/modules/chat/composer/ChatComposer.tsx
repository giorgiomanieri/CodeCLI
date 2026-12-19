import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ChangeEvent,
  ClipboardEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  RefObject,
  TouchEvent,
} from 'react';
import { EraserIcon, PaperclipIcon, MessageCircleQuestion, SquareSlashIcon, XIcon, Loader2, PencilIcon } from 'lucide-react';

import { useVoiceInput } from '@/modules/chat/hooks/useVoiceInput';
import { useVoiceAvailable } from '@/modules/chat/hooks/useVoiceAvailable';
import { usePhoneDictation } from '@/modules/chat/hooks/usePhoneDictation';
import { MCP_ELICITATION_TOOL_NAME } from '@/shared/constants';
import type { AttachmentRejection, BackgroundSendChoice, BackgroundSendPrompt, PendingSteer, QueuedDraft, ScheduledMessage, SlashCommand,SessionActivity,SubagentSummary,PendingPermissionRequest,PermissionMode,ProviderModelOption,LLMProvider } from '@/shared/types';
import {
  PromptInput,
  PromptInputHeader,
  PromptInputBody,
  PromptInputTextarea,
  PromptInputFooter,
  PromptInputTools,
  PromptInputButton,
  PromptInputSubmit,
} from '@/modules/chat/composer/PromptInput';
import CommandMenu from '@/modules/chat/composer/CommandMenu';
import { CodeModeToggle } from '@/modules/claude-mods';
import ActivityIndicator from '@/modules/chat/composer/ActivityIndicator';
import TaskProgressBar from '@/modules/chat/composer/TaskProgressBar';
import type { TaskProgress } from '@/modules/chat/utils/taskProgress';
import type { RunningOperation } from '@/modules/chat/utils/runningOperation';
import ComposerAttachment from '@/modules/chat/composer/ComposerAttachment';
import AttachmentRejectionNotice from '@/modules/chat/composer/AttachmentRejectionNotice';
import VoiceInputButton from '@/modules/chat/composer/VoiceInputButton';
import PermissionRequestsBanner from '@/modules/chat/composer/PermissionRequestsBanner';
import TokenUsageSummary from '@/modules/chat/composer/TokenUsageSummary';
import ComposerSessionStatus from '@/modules/chat/composer/ComposerSessionStatus';
import QueuedMessageCard from '@/modules/chat/composer/QueuedMessageCard';
import SteeredMessageCard from '@/modules/chat/composer/SteeredMessageCard';
import BackgroundSendDialog from '@/modules/chat/composer/BackgroundSendDialog';
import { ScheduleMessagePopover } from '@/modules/chat/composer/ScheduleMessagePopover';
import { ScheduledMessageList } from '@/modules/chat/composer/ScheduledMessageList';
import ComposerModelMenu from '@/modules/chat/composer/ComposerModelMenu';
import ComposerPermissionMenu from '@/modules/chat/composer/ComposerPermissionMenu';
import ComposerSendMenu from '@/modules/chat/composer/ComposerSendMenu';
import MobileComposerTools from '@/modules/chat/composer/MobileComposerTools';
import { useIsMobileChat } from '@/modules/chat/context/MobileChatContext';
import { useIsViewportShort } from '@/modules/chat/hooks/useIsViewportShort';

type MentionableFile = {
  name: string;
  path: string;
};

// A stable empty default, so a composer with no steered messages (every
// caller but the chat tab) does not get a new array each render.
const NO_PENDING_STEERS: PendingSteer[] = [];

type ChatComposerProps = {
  pendingPermissionRequests: PendingPermissionRequest[];
  handlePermissionDecision: (
    requestIds: string | string[],
    decision: { allow?: boolean; message?: string; rememberEntry?: string | null; updatedInput?: unknown; deferToTerminal?: boolean; alwaysAllow?: boolean },
  ) => void;
  handleGrantToolPermission: (suggestion: { entry: string; toolName: string }) => { success: boolean };
  activity: SessionActivity | null;
  isLoading: boolean;
  onAbortSession: () => void;
  /** Whether the viewed session can currently be interrupted; threaded to the send menu's Stop row, which otherwise looks actionable while `onAbortSession` already no-ops. Defaults to true so existing callers and tests, which never had a non-interruptible turn, keep working. */
  canAbortSession?: boolean;
  permissionMode: PermissionMode;
  availablePermissionModes: PermissionMode[];
  onSelectPermissionMode: (mode: PermissionMode) => void;
  providerLabel: string;
  effort: string;
  availableEffortOptions: NonNullable<ProviderModelOption['effort']>['values'];
  onSelectEffort: (effort: string) => void;
  model: string;
  availableModelOptions: ProviderModelOption[];
  onSelectModel: (model: string) => void;
  modelsLoading: boolean;
  /** Another agent's models, which move the session to it (ComposerModelMenu). */
  otherProviderModels?: { provider: LLMProvider; name: string; options: ProviderModelOption[] }[];
  onSelectOtherProviderModel?: (provider: LLMProvider, model: string) => void;
  tokenBudget: Record<string, unknown> | null;
  onShowTokenUsage: () => void;
  /** Clears the session's context; absent when the session cannot be cleared. */
  onClearContext?: () => void;
  onToggleCommandMenu: () => void;
  hasInput: boolean;
  onClearInput: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement> | MouseEvent<HTMLButtonElement> | TouchEvent<HTMLButtonElement>) => void;
  isDragActive: boolean;
  queuedDraft: QueuedDraft | null;
  backgroundSendPrompt: BackgroundSendPrompt | null;
  onResolveBackgroundSendPrompt: (choice: BackgroundSendChoice) => void;
  /** Set while the composer is replacing an already-sent message. */
  isEditingSentMessage: boolean;
  onCancelEditMessage: () => void;
  /** Messages waiting to be sent to this session later. */
  scheduledMessages: ScheduledMessage[];
  onScheduleMessage: (scheduledFor: Date) => void;
  onCancelScheduledMessage: (id: string) => void;
  onEditQueuedDraft: () => void;
  onDeleteQueuedDraft: () => void;
  /** Handle send menu choices (queue, steer, side question, send). */
  onSendMenuChoice?: (choice: 'queue' | 'steer' | 'sideQuestion' | 'send') => void;
  /** False until the capability matrix has loaded, or for a provider it does not list; passed through to the send menu and the background-send dialog so neither offers a side question that would be refused. */
  supportsSideQuestions?: boolean;
  isSideChatOpen?: boolean;
  /** Opens or closes the side chat; no button without it. */
  onToggleSideChat?: () => void;
  /** Whether the provider can take a message into a running turn; gates the send menu's Steer row the same way `supportsSideQuestions` gates its row. */
  supportsSteering?: boolean;
  /** Messages sent into the running turn that the agent has not read yet, each shown as a card above the composer until its echo lands in the transcript. */
  pendingSteers?: PendingSteer[];
  attachedFiles: File[];
  onRemoveAttachment: (index: number) => void;
  /** Puts an edited image in the place of the attachment at `index`. */
  onReplaceAttachment?: (index: number, edited: File) => void;
  /** Shows the Code Mode button: for a Claude session already open, whose start screen with the full switch is gone. */
  codeModeSessionId?: string;
  /** The open session, whose turn, tokens and cache are shown; none before the first message. */
  sessionId?: string;
  /** How many messages have been sent in it; undefined while unknown. */
  turn?: number;
  /** The tool the agent runs right now, named in the status line; null while it thinks or writes. */
  runningOperation?: RunningOperation | null;
  /** The agent's list of activities, for the bar above the input; null without one. */
  taskProgress?: TaskProgress | null;
  /** The subagents of this session at work now, for the button above the input. */
  runningSubagents?: SubagentSummary[];
  /** Files the latest attach attempt refused (too large, or past the count limit), listed in a notice above the chips. */
  attachmentRejections: AttachmentRejection[];
  onDismissAttachmentRejections: () => void;
  showFileDropdown: boolean;
  filteredFiles: MentionableFile[];
  selectedFileIndex: number;
  onSelectFile: (file: MentionableFile) => void;
  filteredCommands: SlashCommand[];
  selectedCommandIndex: number;
  onCommandSelect: (command: SlashCommand, index: number, isHover: boolean) => void;
  onCloseCommandMenu: () => void;
  isCommandMenuOpen: boolean;
  frequentCommands: SlashCommand[];
  getRootProps: (...args: unknown[]) => Record<string, unknown>;
  getInputProps: (...args: unknown[]) => Record<string, unknown>;
  openAttachmentPicker: () => void;
  inputHighlightRef: RefObject<HTMLDivElement>;
  renderInputWithMentions: (text: string) => ReactNode;
  textareaRef: RefObject<HTMLTextAreaElement>;
  input: string;
  onVoiceTranscript?: (text: string, send?: boolean) => void;
  /** Adds text after the draft and focuses the textarea; a question card hands an answer over with it. */
  onInsertText?: (text: string) => void;
  onInputChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  onTextareaClick: (event: MouseEvent<HTMLTextAreaElement>) => void;
  onTextareaKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onTextareaPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onTextareaScrollSync: (target: HTMLTextAreaElement) => void;
  onTextareaInput: (event: FormEvent<HTMLTextAreaElement>) => void;
  isInputFocused?: boolean;
  onInputFocusChange?: (focused: boolean) => void;
  placeholder: string;
  isTextareaExpanded: boolean;
  sendByCtrlEnter?: boolean;
  /** Split view: brings the hidden terminal back, for "Answer in terminal" on a hook request. */
  onShowShell?: () => void;
};

/**
 * Rendered by chat's ChatInterface as the whole input area: textarea, pending
 * attachments, queued message, permission banner, voice input and the
 * model/permission popovers that drive the next turn.
 */
export default function ChatComposer({
  pendingPermissionRequests,
  handlePermissionDecision,
  handleGrantToolPermission,
  activity,
  isLoading,
  onAbortSession,
  canAbortSession = true,
  permissionMode,
  availablePermissionModes,
  onSelectPermissionMode,
  providerLabel,
  effort,
  availableEffortOptions,
  onSelectEffort,
  model,
  availableModelOptions,
  onSelectModel,
  modelsLoading,
  otherProviderModels,
  onSelectOtherProviderModel,
  tokenBudget,
  onClearContext,
  onShowTokenUsage,
  onToggleCommandMenu,
  hasInput,
  onClearInput,
  onSubmit,
  isDragActive,
  queuedDraft,
  backgroundSendPrompt,
  onResolveBackgroundSendPrompt,
  isEditingSentMessage,
  onCancelEditMessage,
  scheduledMessages,
  onScheduleMessage,
  onCancelScheduledMessage,
  onEditQueuedDraft,
  onDeleteQueuedDraft,
  onSendMenuChoice,
  supportsSideQuestions,
  isSideChatOpen = false,
  onToggleSideChat,
  supportsSteering = false,
  pendingSteers = NO_PENDING_STEERS,
  attachedFiles,
  onRemoveAttachment,
  onReplaceAttachment,
  runningOperation = null,
  taskProgress = null,
  runningSubagents,
  codeModeSessionId,
  sessionId,
  turn,
  attachmentRejections,
  onDismissAttachmentRejections,
  showFileDropdown,
  filteredFiles,
  selectedFileIndex,
  onSelectFile,
  filteredCommands,
  selectedCommandIndex,
  onCommandSelect,
  onCloseCommandMenu,
  isCommandMenuOpen,
  frequentCommands,
  getRootProps,
  getInputProps,
  openAttachmentPicker,
  inputHighlightRef,
  renderInputWithMentions,
  textareaRef,
  input,
  onVoiceTranscript,
  onInsertText,
  onInputChange,
  onTextareaClick,
  onTextareaKeyDown,
  onTextareaPaste,
  onTextareaScrollSync,
  onTextareaInput,
  isInputFocused = false,
  onInputFocusChange,
  placeholder,
  isTextareaExpanded,
  sendByCtrlEnter,
  onShowShell,
}: ChatComposerProps) {
  const { t } = useTranslation('chat');
  const isMobile = useIsMobileChat();
  const isViewportShort = useIsViewportShort();
  const fileDropdownRef = useRef<HTMLDivElement | null>(null);
  const selectedFileRef = useRef<HTMLDivElement | null>(null);
  const commandMenuPosition = useMemo(() => {
    if (!isCommandMenuOpen) {
      return { top: 0, left: 16, bottom: 90 };
    }
    const textareaRect = textareaRef.current?.getBoundingClientRect();
    return {
      top: textareaRect ? Math.max(16, textareaRect.top - 316) : 0,
      left: textareaRect ? textareaRect.left : 16,
      bottom: textareaRect ? window.innerHeight - textareaRect.top + 8 : 90,
    };
  }, [isCommandMenuOpen, textareaRef]);

  useEffect(() => {
    const dropdown = fileDropdownRef.current;
    const selectedFile = selectedFileRef.current;
    if (!showFileDropdown || !dropdown || !selectedFile) {
      return;
    }

    const itemTop = selectedFile.offsetTop;
    const itemBottom = itemTop + selectedFile.offsetHeight;
    const visibleTop = dropdown.scrollTop;
    const visibleBottom = visibleTop + dropdown.clientHeight;

    if (itemTop < visibleTop) {
      dropdown.scrollTop = itemTop;
    } else if (itemBottom > visibleBottom) {
      dropdown.scrollTop = itemBottom - dropdown.clientHeight;
    }
  }, [selectedFileIndex, showFileDropdown]);

  // Voice state is hosted here (not in the mic button) so the main Send button can stop
  // recording and send the transcript in one tap, the way the mic button drops it in the box.
  const voiceAvailable = useVoiceAvailable();
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const voiceErrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleVoiceError = useCallback((msg: string) => {
    setVoiceError(msg);
    if (voiceErrorTimer.current) clearTimeout(voiceErrorTimer.current);
    voiceErrorTimer.current = setTimeout(() => setVoiceError(null), 4000);
  }, []);
  useEffect(() => () => {
    if (voiceErrorTimer.current) clearTimeout(voiceErrorTimer.current);
  }, []);
  const noopTranscript = useCallback(() => {}, []);
  const { state: voiceState, toggle: voiceToggle, stop: voiceStop } = useVoiceInput(
    onVoiceTranscript ?? noopTranscript,
    handleVoiceError,
  );
  const phoneDictation = usePhoneDictation(onVoiceTranscript);
  const isRecording = voiceState === 'recording';
  const isTranscribing = voiceState === 'transcribing';

  // Detect if an interactive panel that takes the person's answer is active:
  // a question from the agent, or an MCP server's request for input.
  const hasQuestionPanel = pendingPermissionRequests.some(
    (r) => r.toolName === 'AskUserQuestion' || r.toolName === MCP_ELICITATION_TOOL_NAME
  );

  // Hide the thinking/status bar while any permission request is pending
  const hasPendingPermissions = pendingPermissionRequests.length > 0;
  const hasActivityIndicator = Boolean((activity || runningSubagents?.length) && !hasPendingPermissions);

  const hasQueuedDraft = Boolean(queuedDraft);
  const hasAnyInput = Boolean(input.trim() || attachedFiles.length > 0);
  const canQueueDraft = isLoading && hasAnyInput;
  const submitHint = canQueueDraft
    ? hasQueuedDraft
      ? t('input.hintText.appendQueued', { defaultValue: 'Enter to add to the queued message' })
      : t('input.hintText.queue', { defaultValue: 'Enter to queue your next message' })
    : sendByCtrlEnter
      ? t('input.hintText.ctrlEnter')
      : t('input.hintText.enter');
  // With an empty composer during a turn the green button is the one-tap Stop,
  // so it says so to screen readers as it did before the send menu existed.
  const submitAriaLabel =
    isLoading && !hasAnyInput && !isRecording && !isTranscribing ? t('input.stop') : t('input.send');

  return (
    <div className={`chat-composer-shell ${isMobile && hasQuestionPanel ? 'chat-composer-shell-uncontained' : ''} relative flex-shrink-0 px-2 pb-2 pt-0 sm:px-4 sm:pb-4 md:px-0 md:pb-6`}>
      {!hasPendingPermissions && (
        // The outer box is inset by the shell's horizontal padding so it matches the
        // shell's content box. The input below takes its percentage width from that
        // content box, so the tabs line up with the input's edges at every pane width.
        <div className="pointer-events-none absolute inset-x-2 bottom-full z-10 translate-y-px bg-transparent sm:inset-x-4 md:inset-x-0">
          <div className="chat-content-width mx-auto">
            <ActivityIndicator activity={activity} operation={runningOperation} onAbort={onAbortSession} runningSubagents={runningSubagents} sessionId={sessionId} isInputFocused={isInputFocused} />
          </div>
        </div>
      )}

      <div className="chat-content-width mx-auto">
        <TaskProgressBar key={sessionId} progress={taskProgress} isProcessing={isLoading} />
      </div>

      {pendingPermissionRequests.length > 0 && (
        <div className="mx-auto mb-3 chat-content-width">
          <PermissionRequestsBanner
            pendingPermissionRequests={pendingPermissionRequests}
            providerLabel={providerLabel}
            handlePermissionDecision={handlePermissionDecision}
            handleGrantToolPermission={handleGrantToolPermission}
            onShowShell={onShowShell}
            onInsertText={onInsertText}
          />
        </div>
      )}

      <ScheduledMessageList
        scheduledMessages={scheduledMessages}
        onCancel={onCancelScheduledMessage}
      />

      {isEditingSentMessage && (
        <div className="mx-auto mb-2 flex chat-content-width items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-foreground">
          <PencilIcon className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span className="min-w-0 flex-1">
            {t('composer.editing.title')}
            {' — '}
            <span className="text-muted-foreground">{t('composer.editing.filesNotReverted')}</span>
          </span>
          <button
            type="button"
            onClick={onCancelEditMessage}
            className="shrink-0 rounded-md px-2 py-1 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t('composer.editing.cancel')}
          </button>
        </div>
      )}

      <BackgroundSendDialog
        prompt={backgroundSendPrompt}
        supportsSideQuestions={supportsSideQuestions}
        hasText={Boolean(input.trim())}
        onResolve={onResolveBackgroundSendPrompt}
      />

      {pendingSteers.map((steer) => (
        <SteeredMessageCard key={steer.messageId} steer={steer} providerLabel={providerLabel} />
      ))}

      {queuedDraft && (
        <QueuedMessageCard
          content={queuedDraft.content}
          attachmentCount={
            queuedDraft.uploadedAttachments?.length ?? queuedDraft.attachments.length
          }
          onEdit={onEditQueuedDraft}
          onDelete={onDeleteQueuedDraft}
        />
      )}

      {/* The question panel replaces the input, but how to answer often depends on
          how much context is left, so the token usage stays reachable below it. */}
      {hasQuestionPanel && (
        <div className="mx-auto flex chat-content-width justify-end">
          <TokenUsageSummary usage={tokenBudget} onClick={onShowTokenUsage} />
        </div>
      )}

      {!hasQuestionPanel && <div className="relative mx-auto chat-content-width">
        {showFileDropdown && filteredFiles.length > 0 && (
          <div
            ref={fileDropdownRef}
            className="absolute bottom-full left-0 right-0 z-50 mb-2 max-h-48 overflow-y-auto rounded-xl border border-border/50 bg-card/95 shadow-lg backdrop-blur-md"
          >
            {filteredFiles.map((file, index) => (
              <div
                key={file.path}
                ref={index === selectedFileIndex ? selectedFileRef : undefined}
                className={`cursor-pointer touch-manipulation border-b border-border/30 px-4 py-3 last:border-b-0 ${
                  index === selectedFileIndex
                    ? 'bg-primary/8 text-primary'
                    : 'text-foreground hover:bg-accent/50'
                }`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onSelectFile(file);
                }}
              >
                <div className="text-sm font-medium">{file.name}</div>
                <div className="font-mono text-xs text-muted-foreground">{file.path}</div>
              </div>
            ))}
          </div>
        )}

        <CommandMenu
          commands={filteredCommands}
          selectedIndex={selectedCommandIndex}
          onSelect={onCommandSelect}
          onClose={onCloseCommandMenu}
          position={commandMenuPosition}
          isOpen={isCommandMenuOpen}
          frequentCommands={frequentCommands}
        />

        <PromptInput
          onSubmit={onSubmit as (event: FormEvent<HTMLFormElement>) => void}
          status={isLoading ? 'streaming' : 'ready'}
          className={[
            isTextareaExpanded ? 'chat-input-expanded' : '',
            hasActivityIndicator ? 'rounded-t-none' : '',
          ].filter(Boolean).join(' ')}
          {...getRootProps()}
        >
          {isDragActive && (
            <div className="absolute inset-0 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/50 bg-primary/15">
              <div className="rounded-xl border border-border/30 bg-card p-4 shadow-lg">
                <svg className="mx-auto mb-2 h-8 w-8 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
                  />
                </svg>
                <p className="text-sm font-medium">{t('input.dropFiles')}</p>
              </div>
            </div>
          )}

          {(attachmentRejections.length > 0 || attachedFiles.length > 0) && (
            <PromptInputHeader className="flex flex-col gap-2">
              <AttachmentRejectionNotice
                rejections={attachmentRejections}
                onDismiss={onDismissAttachmentRejections}
              />
              {attachedFiles.length > 0 && (
                <div className="rounded-xl bg-muted/40 p-2">
                  <div className="flex flex-wrap gap-2">
                    {attachedFiles.map((file, index) => (
                      <ComposerAttachment
                        key={`${file.name}-${file.lastModified}-${index}`}
                        file={file}
                        onRemove={() => onRemoveAttachment(index)}
                        onReplace={(edited) => onReplaceAttachment?.(index, edited)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </PromptInputHeader>
          )}

          <input {...getInputProps()} />

          <PromptInputBody>
            <div ref={inputHighlightRef} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl">
              <div className="chat-input-placeholder block w-full whitespace-pre-wrap break-words px-4 pb-1 pt-3 text-sm leading-6 text-transparent">
                {renderInputWithMentions(input)}
              </div>
            </div>

            <PromptInputTextarea
              ref={textareaRef}
              dir="auto"
              value={input}
              onChange={onInputChange}
              onClick={onTextareaClick}
              onKeyDown={onTextareaKeyDown}
              onPaste={onTextareaPaste}
              onScroll={(event) => onTextareaScrollSync(event.target as HTMLTextAreaElement)}
              onFocus={() => onInputFocusChange?.(true)}
              onBlur={() => onInputFocusChange?.(false)}
              onInput={onTextareaInput}
              placeholder={placeholder}
              // Three lines on a phone, two while its keyboard is open: the rest of the screen is for the chat.
              className={isMobile ? (isViewportShort ? 'max-h-16 sm:max-h-16' : 'max-h-[88px] sm:max-h-[88px]') : undefined}
            />
        </PromptInputBody>

        {isMobile && voiceError && <p role="alert" className="px-4 pb-1 text-xs text-red-500">{voiceError}</p>}

        {/* One row of 44px buttons on a phone; the tools that do not fit are in MobileComposerTools. */}
        <PromptInputFooter className={isMobile ? 'gap-1.5 [&_button]:h-11 [&_button]:min-w-11' : 'flex-wrap gap-y-1'}>
          <PromptInputTools className="min-w-0">
            {/* On a phone the one that stops the recording takes its place meanwhile: there is room for five buttons. */}
            {!(isMobile && voiceState !== 'idle') && (
              <PromptInputButton
                tooltip={{ content: t('input.attachFiles') }}
                onClick={openAttachmentPicker}
                aria-label={t('input.attachFiles')}
              >
                <PaperclipIcon />
              </PromptInputButton>
            )}

            {/* The Android app has it always at hand; with a voice service set up, that one listens. */}
            {onVoiceTranscript && (phoneDictation || (voiceAvailable && (!isMobile || voiceState !== 'idle'))) && (
              <VoiceInputButton state={voiceState} onToggle={voiceAvailable || !phoneDictation ? voiceToggle : phoneDictation} errorMsg={isMobile ? null : voiceError} />
            )}

            {!isMobile && (
              <>
                <TokenUsageSummary usage={tokenBudget} sessionId={sessionId} onClick={onShowTokenUsage} />

                {sessionId && <ComposerSessionStatus sessionId={sessionId} turn={turn} />}

                {onClearContext && (
                  <PromptInputButton
                    tooltip={{ content: t('misc.clearContext') }}
                    onClick={onClearContext}
                    // A running turn is still writing to the context being cleared.
                    disabled={isLoading}
                    aria-label={t('misc.clearContext')}
                  >
                    <EraserIcon />
                  </PromptInputButton>
                )}

                <PromptInputButton
                  tooltip={{ content: t('input.showAllCommands') }}
                  onClick={onToggleCommandMenu}
                  aria-label={t('input.showAllCommands')}
                >
                  <SquareSlashIcon />
                </PromptInputButton>

                {supportsSideQuestions && onToggleSideChat && (
                  <PromptInputButton
                    tooltip={{ content: t(isSideChatOpen ? 'sideQuestion.closeSideChat' : 'sideQuestion.openSideChat') }}
                    onClick={onToggleSideChat}
                    aria-label={t(isSideChatOpen ? 'sideQuestion.closeSideChat' : 'sideQuestion.openSideChat')}
                    aria-pressed={isSideChatOpen}
                    className={isSideChatOpen ? 'text-purple-500 dark:text-purple-400' : undefined}
                  >
                    <MessageCircleQuestion />
                  </PromptInputButton>
                )}

                {hasInput && (
                  <PromptInputButton
                    tooltip={{ content: t('input.clearInput', { defaultValue: 'Clear input' }) }}
                    onClick={onClearInput}
                    className="composer-wide-only hidden sm:flex"
                  >
                    <XIcon />
                  </PromptInputButton>
                )}
              </>
            )}
          </PromptInputTools>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            {!isMobile && (
              <ScheduleMessagePopover
                disabled={!input.trim()}
                onSchedule={onScheduleMessage}
              />
            )}

            <ComposerModelMenu
              effort={effort}
              effortOptions={availableEffortOptions}
              onSelectEffort={onSelectEffort}
              model={model}
              modelOptions={availableModelOptions}
              onSelectModel={onSelectModel}
              modelsLoading={modelsLoading}
              otherProviders={otherProviderModels}
              onSelectOtherProviderModel={onSelectOtherProviderModel}
            />

            {!isMobile && codeModeSessionId && <CodeModeToggle key={codeModeSessionId} sessionId={codeModeSessionId} />}

            <ComposerPermissionMenu
              permissionMode={permissionMode}
              permissionModes={availablePermissionModes}
              onSelectPermissionMode={onSelectPermissionMode}
              providerLabel={providerLabel}
            />

            {isMobile && (
              <MobileComposerTools
                tokenBudget={tokenBudget}
                onShowTokenUsage={onShowTokenUsage}
                sessionId={sessionId}
                turn={turn}
                onStartVoice={onVoiceTranscript && voiceAvailable && !phoneDictation && voiceState === 'idle' ? voiceToggle : undefined}
                onClearContext={onClearContext}
                isLoading={isLoading}
                onToggleCommandMenu={onToggleCommandMenu}
                onToggleSideChat={supportsSideQuestions ? onToggleSideChat : undefined}
                isSideChatOpen={isSideChatOpen}
                hasText={Boolean(input.trim())}
                onScheduleMessage={onScheduleMessage}
                codeModeSessionId={codeModeSessionId}
              />
            )}

            {(isLoading || activity?.background) && hasAnyInput && !isRecording && !isTranscribing ? (
              // The caret-trigger menu only replaces the plain button when there is
              // something to send: an empty composer during a turn keeps the
              // one-tap ■ Stop below, and an empty composer during background
              // work keeps the plain disabled ↑, exactly as on `main`.
              <ComposerSendMenu
                state={isLoading ? 'responding' : 'background'}
                hasInput={hasAnyInput}
                hasText={Boolean(input.trim())}
                canAbortSession={canAbortSession}
                supportsSideQuestions={supportsSideQuestions}
                supportsSteering={supportsSteering}
                sendByCtrlEnter={sendByCtrlEnter}
                onSelect={(choice) => {
                  if (choice === 'stop') {
                    onAbortSession();
                    return;
                  }
                  onSendMenuChoice?.(choice);
                }}
              />
            ) : (
              <PromptInputSubmit
                onClick={
                  isTranscribing
                    ? undefined
                    : isLoading && !isRecording
                      ? onAbortSession
                      : isRecording
                        ? (e: MouseEvent<HTMLButtonElement>) => {
                            e.preventDefault();
                            voiceStop({ send: true });
                          }
                        : undefined
                }
                disabled={
                  // Transcribing shows the same spinner as a running turn, but it
                  // is not a turn: disable the button so a tap cannot reach
                  // `onAbortSession` and end an unrelated in-flight turn.
                  isTranscribing
                    ? true
                    : isLoading
                      // With an empty composer this button is the one-tap Stop
                      // (see `onClick` above), so it disables on `canAbortSession`
                      // exactly like the send menu's Stop row does. Recording
                      // keeps its own voice-stop behavior either way.
                      ? !isRecording && !canAbortSession
                      : isRecording
                        ? false
                        : !hasAnyInput
                }
                aria-label={submitAriaLabel}
                title={isLoading ? submitAriaLabel : `${submitAriaLabel}\n${submitHint}`}
              >
                {isTranscribing ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : undefined}
              </PromptInputSubmit>
            )}
          </div>

          {/* Only while Enter does something else than sending; the send button's tooltip has the shortcuts. */}
          {canQueueDraft && (
            <div className="order-last hidden basis-full px-2 text-center text-xs leading-4 text-muted-foreground lg:block">
              {submitHint}
            </div>
          )}
        </PromptInputFooter>
      </PromptInput>
      </div>}
    </div>
  );
}
