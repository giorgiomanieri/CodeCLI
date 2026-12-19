import { memo, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, ChevronRight, GitBranchIcon, PencilIcon, Wrench, XIcon } from 'lucide-react';

import type { ChatMessage, ClaudePermissionSuggestion, PermissionGrantResult, LLMProvider,DiffLine,Project,QuoteReference } from '@/shared/types';
import { LinkifiedText } from '@/shared/ui/LinkifiedText';
import { AGENT_DISPLAY_NAMES } from '@/shared/constants';
import { formatUsageLimitText, stripProposedPlanEnvelope } from '@/modules/chat/utils/chatFormatting';
import { ToolRenderer, ToolErrorDisplay, SubagentPanel, WorkflowPanel, shouldHideToolResult } from '@/modules/chat/tools';
import { Shimmer } from '@/shared/ui';
import { Reasoning } from '@/modules/chat/transcript/Reasoning';
import SendToBackgroundButton from '@/modules/chat/transcript/SendToBackgroundButton';
import MessageHoverTime from '@/modules/chat/transcript/MessageHoverTime';
import ReplyAuthor from '@/modules/chat/transcript/ReplyAuthor';
import ChatMessageImages from '@/modules/chat/transcript/ChatMessageImages';
import ChatMessageFiles from '@/modules/chat/transcript/ChatMessageFiles';
import { Markdown } from '@/modules/chat/transcript/Markdown';
import { formatMessageTime } from '@/modules/chat/utils/messageTime';
import { readUserMessage } from '@/modules/chat/utils/storedImages';
import StreamingMarkdown from '@/modules/chat/transcript/StreamingMarkdown';
import MessageCopyControl from '@/modules/chat/transcript/MessageCopyControl';
import MobileMessageActions from '@/modules/chat/transcript/MobileMessageActions';
import { useIsMobileChat } from '@/modules/chat/context/MobileChatContext';
import MessageSpeakControl from '@/modules/chat/transcript/MessageSpeakControl';
import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';
import { MemoryCitations } from '@/modules/chat/transcript/MemoryCitations';
import SessionImagePreviews from '@/modules/chat/transcript/SessionImagePreviews';
import { SessionMediaPlayers } from '@/modules/chat/transcript/ChatMediaPlayer';
import { collectMessageImagePaths } from '@/modules/chat/utils/messageImagePaths';
import { collectMessageMedia } from '@/modules/chat/utils/messageMediaPaths';
import { useDismissSideQuestion } from '@/modules/chat/hooks/useSideQuestions';

type MessageComponentProps = {
  message: ChatMessage;
  prevMessage: ChatMessage | null;
  createDiff: (oldStr: string, newStr: string) => DiffLine[];
  onFileOpen?: (filePath: string, diffInfo?: unknown) => void;
  onShowSettings?: () => void;
  onGrantToolPermission?: (suggestion: ClaudePermissionSuggestion) => PermissionGrantResult | null | undefined;
  showRawParameters?: boolean;
  showThinking?: boolean;
  selectedProject?: Project | null;
  provider: LLMProvider | string;
  /**
   * Loads this message back into the composer to be replaced. Absent when the
   * provider cannot re-run a conversation from a chosen point, which is what
   * hides the affordance rather than showing one that would fail.
   */
  onEditMessage?: (message: ChatMessage) => void;
  /**
   * Branches the conversation into a new session ending at this message.
   * Absent when the provider cannot copy a transcript prefix.
   */
  onForkFromMessage?: (message: ChatMessage) => void;
  /**
   * Goes to the reply a quote in this turn was taken from. The message comes
   * along because the source is looked for among the replies before it.
   */
  onOpenQuoteSource?: (reference: QuoteReference, message: ChatMessage) => void;
  /** Drawn inside an opened group of tool calls, whose rows tell which command each one ran. */
  isInToolGroup?: boolean;
};

const COPY_HIDDEN_TOOL_NAMES = new Set(['Bash', 'Edit', 'Write', 'ApplyPatch']);

/** Used by MessageComponent's side-question header, to dismiss the whole question/answer pair. */
function SideQuestionDismissButton({ label, onDismiss }: { label: string; onDismiss: () => void }) {
  return (
    <button
      type="button"
      onClick={onDismiss}
      title={label}
      aria-label={label}
      className="rounded p-1 text-muted-foreground opacity-70 transition-opacity hover:bg-muted hover:opacity-100"
    >
      <XIcon className="h-3.5 w-3.5" />
    </button>
  );
}

/**
 * Rendered by chat's ChatMessagesPane and ToolGroupContainer to draw one
 * transcript entry — user turn, assistant turn, or a tool call and its result.
 */
const MessageComponent = memo(({ message, prevMessage, createDiff, onFileOpen, showRawParameters, showThinking, selectedProject, provider, onEditMessage, onForkFromMessage, onOpenQuoteSource, isInToolGroup = false }: MessageComponentProps) => {
  const { t, i18n } = useTranslation('chat');
  // A side question never groups with its neighbours: it is drawn as its own
  // tinted aside regardless of what came before or after it.
  const isGrouped = Boolean(prevMessage) && !message.sideQuestion && !prevMessage?.sideQuestion && prevMessage?.type === message.type &&
    ((prevMessage?.type === 'assistant') ||
      (prevMessage?.type === 'user') ||
      (prevMessage?.type === 'tool') ||
      (prevMessage?.type === 'error'));
  // Every reply and every piece of reasoning names its author; the rows of tool calls never do.
  const showsAuthor = message.type === 'assistant' && !message.isToolUse;
  const messageRef = useRef<HTMLDivElement | null>(null);
  const dismissSideQuestion = useDismissSideQuestion();
  const handleDismissSideQuestion = useCallback(() => {
    if (!message.sideQuestion) {
      return;
    }
    dismissSideQuestion(message.sideQuestion.sessionId, message.sideQuestion.sideQuestionId).catch((error: unknown) => {
      console.error('Failed to dismiss side question:', error);
    });
  }, [dismissSideQuestion, message.sideQuestion]);
  // A picture sent through the terminal is a path in the text: it is drawn as a thumbnail instead.
  // A handoff from the agent a session left is drawn folded above the prompt it rode in on.
  const { text: userCopyContent, images: userImages, handoff: userHandoff } = useMemo(
    () => (message.type === 'user'
      ? readUserMessage(String(message.content || ''), message.images)
      : { text: String(message.content || ''), images: [], handoff: undefined }),
    [message.content, message.images, message.type],
  );
  const formattedMessageContent = useMemo(
    () => {
      const content = formatUsageLimitText(String(message.content || ''));
      return provider === 'codex' && message.type === 'assistant' && !message.isThinking
        ? stripProposedPlanEnvelope(content)
        : content;
    },
    [message.content, message.isThinking, message.type, provider]
  );
  // Images the row names, previewed under it once it has finished streaming.
  const imagePreviewPaths = useMemo(() => collectMessageImagePaths(message), [message]);
  const mediaPlayers = useMemo(() => collectMessageMedia(message), [message]);
  const assistantCopyContent = message.isToolUse
    ? String(message.displayText || message.content || '')
    : formattedMessageContent;
  const isCommandOrFileEditToolResponse = Boolean(
    message.isToolUse && COPY_HIDDEN_TOOL_NAMES.has(String(message.toolName || ''))
  );
  // Copy and speak are affordances for a live conversation. In an exported
  // document there is nothing to click, and rendering them statically would
  // also pull in browser-only voice state that a document render has no
  // provider for.
  const isExporting = useIsExportingTranscript();
  const isMobile = useIsMobileChat() && !isExporting;
  // Stable across stream ticks, since it is part of what the memoized markdown
  // render is keyed on. An exported document has no transcript to scroll.
  const handleQuoteClick = useMemo(
    () => (onOpenQuoteSource && !isExporting
      ? (reference: QuoteReference) => onOpenQuoteSource(reference, message)
      : undefined),
    [isExporting, message, onOpenQuoteSource],
  );
  const shouldShowUserCopyControl = !isExporting && message.type === 'user' && userCopyContent.trim().length > 0;
  const shouldShowAssistantCopyControl = !isExporting &&
    message.type === 'assistant' &&
    assistantCopyContent.trim().length > 0 &&
    !isCommandOrFileEditToolResponse &&
    !message.isThinking;


  const formattedTime = useMemo(() => formatMessageTime(message.timestamp, i18n?.language), [message.timestamp, i18n?.language]);
  // A phone and an exported document have no pointer to ask with, so there the time stays written under the message.
  const hasFixedTime = isExporting || isMobile;
  // The end of a tool call's row is taken by its duration and buttons: the time is the row's tooltip instead.
  const isToolRow = Boolean(message.isToolUse) || message.type === 'tool';
  const shouldHideThinkingMessage = Boolean(message.isThinking && !showThinking);

  if (shouldHideThinkingMessage) {
    return null;
  }

  if (message.sideQuestion) {
    // A side question is one aside drawn as two rows: the question row is its
    // top half, the answer row its bottom half, joined by the subagent rail
    // and tint (the pane drops the gap between them). Who said what is told
    // apart the way the session's own turns are: the asker's bubble on the
    // right, the agent's plain text on the left. It never had edit, fork or
    // grouping affordances, because the session itself never saw it.
    const isAnswerRow = message.type === 'assistant';
    const isPendingAnswer = isAnswerRow && message.sideQuestion.status === 'running' && !String(message.content || '').trim();
    const railClassName = 'border-l-2 border-l-purple-500 bg-purple-500/5 px-3 dark:border-l-purple-400 dark:bg-purple-400/10';
    return (
      <div
        ref={messageRef}
        data-message-timestamp={message.timestamp || undefined}
        className="chat-message side-question group/message w-full px-3 sm:px-0"
      >
        {isAnswerRow ? (
          <div className={`${railClassName} rounded-b-lg pb-2 pt-1.5`}>
            <div dir="auto" className="text-sm">
              {isPendingAnswer ? (
                <Shimmer>{t('sideQuestion.pending')}</Shimmer>
              ) : (
                <Markdown className="prose prose-sm prose-gray max-w-none font-serif dark:prose-invert">
                  {formattedMessageContent}
                </Markdown>
              )}
            </div>
            {hasFixedTime ? (
              <div className="mt-1 text-xs text-muted-foreground">{formattedTime}</div>
            ) : (
              <MessageHoverTime time={formattedTime} className="mt-1 block" />
            )}
          </div>
        ) : (
          <div className={`${railClassName} rounded-t-lg pb-1.5 pt-2`}>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Bot className="h-3.5 w-3.5 flex-shrink-0 text-purple-500 dark:text-purple-400" />
              <span className="min-w-0 flex-1 truncate">{t('sideQuestion.label')}</span>
              {!hasFixedTime && <MessageHoverTime time={formattedTime} />}
              {!isExporting && (
                <SideQuestionDismissButton label={t('sideQuestion.dismiss')} onDismiss={handleDismissSideQuestion} />
              )}
            </div>
            <div className="mt-1.5 flex justify-end">
              <div
                dir="auto"
                className="max-w-[85%] break-words rounded-2xl rounded-br-md border border-border bg-muted px-3 py-2 font-serif text-sm text-foreground shadow-sm dark:bg-gray-800"
              >
                <Markdown breaks className="prose prose-sm max-w-none font-serif dark:prose-invert">
                  {message.content}
                </Markdown>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      ref={messageRef}
      data-message-timestamp={message.timestamp || undefined}
      title={isToolRow && !hasFixedTime && formattedTime ? formattedTime : undefined}
      className={`chat-message group/message relative ${message.type} ${isGrouped ? 'grouped' : ''} ${message.type === 'user' ? 'flex justify-end px-3 sm:px-0' : 'px-3 sm:px-0'}`}
    >
      {/* Sticky, so that a message taller than the screen shows its time wherever the pointer is on it.
          The person's is beside the bubble, low enough to clear the buttons that float over the transcript;
          a reply's is at its bottom right corner. */}
      {!hasFixedTime && !isToolRow && (message.type === 'user' ? (
        <MessageHoverTime time={formattedTime} className="sticky top-14 mr-2 mt-3 flex-shrink-0 self-start" />
      ) : (
        <span className="pointer-events-none absolute inset-y-0 right-0 z-[1] flex items-end">
          <MessageHoverTime time={formattedTime} className="sticky bottom-2 block rounded bg-background px-1.5 py-1" />
        </span>
      ))}
      {message.type === 'user' ? (
        /* User turn on the right: claude.ai-style attachment cards above the bubble */
        <div className="flex w-full items-end sm:w-auto sm:max-w-[85%]">
          <div className="flex min-w-0 flex-1 flex-col items-end gap-2 sm:flex-initial">
            {userHandoff && (
              <details className="max-w-full rounded-2xl border border-border/60 px-4 py-2 text-sm text-muted-foreground">
                <summary className="cursor-pointer select-none">
                  {t('agentSwitch.handoffFrom', {
                    agent: AGENT_DISPLAY_NAMES[userHandoff.from as LLMProvider] ?? userHandoff.from,
                    defaultValue: 'Handoff from {{agent}}',
                  })}
                </summary>
                <div dir="auto" className="mt-2 break-words text-foreground">
                  <Markdown breaks className="chat-prose prose prose-sm max-w-none dark:prose-invert">
                    {userHandoff.text}
                  </Markdown>
                </div>
              </details>
            )}
            {userImages.length > 0 && (
              <ChatMessageImages
                images={userImages}
                projectId={selectedProject?.projectId}
              />
            )}
            {message.files && message.files.length > 0 && (
              <ChatMessageFiles files={message.files} />
            )}
            {userCopyContent.trim().length > 0 || (!userImages.length && !message.files?.length) ? (
              <div className="group max-w-full rounded-2xl bg-muted px-4 py-2.5 text-foreground">
                <div dir="auto" className="break-words">
                  <Markdown
                    breaks
                    className="chat-prose prose prose-sm max-w-none font-serif dark:prose-invert"
                    onQuoteClick={handleQuoteClick}
                  >
                    {userCopyContent}
                  </Markdown>
                </div>
                {isMobile && shouldShowUserCopyControl ? (
                  <MobileMessageActions
                    content={userCopyContent}
                    messageType="user"
                    time={formattedTime}
                    onEdit={onEditMessage && message.transcriptAnchorId ? () => onEditMessage(message) : undefined}
                    onFork={onForkFromMessage && message.transcriptAnchorId ? () => onForkFromMessage(message) : undefined}
                  />
                ) : (
                  <div className="mt-1 flex items-center justify-end gap-1 text-xs text-muted-foreground">
                    {onEditMessage && message.transcriptAnchorId && (
                      <button
                        type="button"
                        onClick={() => onEditMessage(message)}
                        title={t('message.editAndResend')}
                        aria-label={t('message.editAndResend')}
                        className="rounded p-1 opacity-0 transition-opacity hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <PencilIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {onForkFromMessage && message.transcriptAnchorId && (
                      <button
                        type="button"
                        onClick={() => onForkFromMessage(message)}
                        title={t('message.forkFromHere')}
                        aria-label={t('message.forkFromHere')}
                        className="rounded p-1 opacity-0 transition-opacity hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <GitBranchIcon className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {shouldShowUserCopyControl && (
                      <MessageCopyControl content={userCopyContent} messageType="user" />
                    )}
                    {hasFixedTime && <span>{formattedTime}</span>}
                  </div>
                )}
              </div>
            ) : hasFixedTime && (
              /* Attachment-only turn: no text bubble, but the timestamp still shows */
              <div className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
                <span>{formattedTime}</span>
              </div>
            )}
          </div>
        </div>
      ) : message.contextCleared ? (
        /* Where the context was cleared: the model remembers nothing above this line */
        <div className="flex w-full items-center gap-3 py-1" role="separator">
          <span className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted-foreground">
            {t('chat:misc.contextCleared', 'Context cleared')}
          </span>
          <span className="h-px flex-1 bg-border" />
        </div>
      ) : message.compact ? (
        /* A compaction: one row with its numbers, which opens its summary when there is one */
        <details className="group/compact w-full">
          <summary
            className={`flex list-none items-center gap-2 py-0.5 [&::-webkit-details-marker]:hidden ${
              message.compactSummary ? 'cursor-pointer' : 'pointer-events-none'
            }`}
          >
            <span
              className={`inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full ${
                message.compact.phase === 'running'
                  ? 'animate-pulse bg-amber-400 dark:bg-amber-500'
                  : message.compact.phase === 'failed'
                    ? 'bg-red-400 dark:bg-red-500'
                    : 'bg-gray-400 dark:bg-gray-500'
              }`}
            />
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {(message.content || 'Compacted').replace(/^Compacted/, () => t('chat:misc.compacted', 'Compacted'))}
            </span>
            {message.compactSummary && (
              <ChevronRight
                className="h-3 w-3 flex-shrink-0 text-gray-400 transition-transform group-open/compact:rotate-90"
                aria-label={t('chat:misc.compactionSummary', 'full summary')}
              />
            )}
          </summary>
          {message.compactSummary && (
            <div className="ml-3.5 mt-1">
              <Markdown className="prose prose-sm prose-gray max-w-none font-serif dark:prose-invert">
                {message.compactSummary}
              </Markdown>
            </div>
          )}
        </details>
      ) : message.isTaskNotification ? (
        /* One row per finished task or agent, which opens its report when there is one */
        <details className="group/task w-full">
          <summary
            className={`flex list-none items-center gap-2 py-0.5 [&::-webkit-details-marker]:hidden ${
              message.taskNotificationResult ? 'cursor-pointer' : 'pointer-events-none'
            }`}
          >
            <span className={`inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full ${message.taskNotificationStatus === 'completed' ? 'bg-green-400 dark:bg-green-500' : 'bg-amber-400 dark:bg-amber-500'}`} />
            <span className="text-xs text-gray-500 dark:text-gray-400">{message.content}</span>
            {message.taskNotificationResult && (
              <ChevronRight
                className="h-3 w-3 flex-shrink-0 text-gray-400 transition-transform group-open/task:rotate-90"
                aria-label={t('chat:misc.openReport')}
              />
            )}
          </summary>
          {message.taskNotificationResult && (
            <div className="ml-3.5 mt-1">
              <Markdown className="prose prose-sm prose-gray max-w-none font-serif dark:prose-invert">
                {message.taskNotificationResult}
              </Markdown>
            </div>
          )}
        </details>
      ) : (
        /* Claude/Error/Tool messages on the left */
        <div className="w-full">
          {showsAuthor && <ReplyAuthor provider={provider} />}
          {!isGrouped && (message.type === 'error' || message.type === 'tool') && (
            <div className="mb-1.5 flex items-center gap-2">
              {message.type === 'error' ? (
                <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-destructive/10 text-xs font-semibold text-destructive">
                  !
                </div>
              ) : (
                <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
              )}
              <div className="text-xs font-medium text-muted-foreground">
                {t(message.type === 'error' ? 'messageTypes.error' : 'messageTypes.tool')}
              </div>
            </div>
          )}

          <div className="w-full">

            {message.isToolUse && message.toolName === 'Workflow' ? (
              /* A workflow launch owns its whole card too. The anchor is what
                 the background-tasks strip scrolls to. */
              <div id={`tool-result-${message.toolId}`} className="scroll-mt-4">
                <WorkflowPanel
                  toolInput={message.toolInput}
                  toolResult={message.toolResult}
                  workflow={message.workflow}
                  taskStatus={message.taskStatus}
                  onFileOpen={onFileOpen}
                  createDiff={createDiff}
                  selectedProject={selectedProject}
                />
              </div>
            ) : message.isSubagentContainer ? (
              /* A spawned agent owns its whole card — header, timeline and
                 result — so it never goes through the tool input/result pair. */
              <div id={`tool-result-${message.toolId}`} className="flex scroll-mt-4 items-start gap-1.5">
                <div className="min-w-0 flex-1">
                <SubagentPanel
                  toolInput={message.toolInput}
                  toolResult={message.toolResult}
                  subagent={message.subagent}
                  taskStatus={message.taskStatus}
                  activity={message.subagentActivity}
                  onFileOpen={onFileOpen}
                  createDiff={createDiff}
                  selectedProject={selectedProject}
                />
                </div>
                <SendToBackgroundButton messages={[message]} />
              </div>
            ) : message.isToolUse ? (
              <>
                <div className="flex flex-col">
                  <div className="flex flex-col">
                    <Markdown className="chat-prose prose prose-sm max-w-none font-serif dark:prose-invert">
                      {String(message.displayText || '')}
                    </Markdown>
                  </div>
                </div>

                {message.toolInput && (
                  // Bash draws its output inside this row rather than in the
                  // result section below, so for a backgrounded command this is
                  // the row the background-tasks strip scrolls to.
                  <div id={message.toolName === 'Bash' ? `tool-result-${message.toolId}` : undefined} className="flex scroll-mt-4 items-start gap-1.5">
                    <div className="min-w-0 flex-1">
                    <ToolRenderer
                      toolName={message.toolName || 'UnknownTool'}
                      toolInput={message.toolInput}
                      toolResult={message.toolResult}
                      toolId={message.toolId}
                      mode="input"
                      onFileOpen={onFileOpen}
                      createDiff={createDiff}
                      selectedProject={selectedProject}
                      showRawParameters={showRawParameters}
                      rawToolInput={typeof message.toolInput === 'string' ? message.toolInput : undefined}
                      toolStatus={message.toolStatus}
                      startedAt={message.timestamp}
                      hideCommand={!isInToolGroup}
                    />
                    </div>
                    <SendToBackgroundButton messages={[message]} />
                  </div>
                )}

                {/* Tool Result Section — Bash renders its output inside the command row above. */}
                {message.toolResult && message.toolName !== 'Bash' && !shouldHideToolResult(message.toolName || 'UnknownTool', message.toolResult) && (
                  message.toolResult.isError ? (
                    // Error results — collapsed red row that expands to the content
                    <div id={`tool-result-${message.toolId}`} className="scroll-mt-4">
                      <ToolErrorDisplay
                        label={t('messageTypes.error')}
                        content={String(message.toolResult.content || '')}
                      />
                    </div>
                  ) : (
                    // Non-error results - route through ToolRenderer (single source of truth)
                    <div id={`tool-result-${message.toolId}`} className="scroll-mt-4">
                      <ToolRenderer
                        toolName={message.toolName || 'UnknownTool'}
                        toolInput={message.toolInput}
                        toolResult={message.toolResult}
                        toolId={message.toolId}
                        mode="result"
                        onFileOpen={onFileOpen}
                        createDiff={createDiff}
                        selectedProject={selectedProject}
                      />
                    </div>
                  )
                )}
              </>
            ) : message.isThinking ? (
              <Reasoning>
                <Markdown className="chat-prose prose prose-sm prose-gray max-w-none font-serif dark:prose-invert">
                  {message.content}
                </Markdown>
                {!isExporting && (
                  <div className="mt-3 flex items-center text-[11px]">
                    <MessageCopyControl content={String(message.content || '')} messageType="assistant" />
                  </div>
                )}
              </Reasoning>
            ) : (
              <div dir="auto" className="text-sm text-gray-700 dark:text-gray-300">
                {showThinking && message.reasoning && (
                  <Reasoning className="mb-3">
                    <Markdown className="chat-prose prose prose-sm prose-gray max-w-none font-serif dark:prose-invert">
                      {message.reasoning}
                    </Markdown>
                  </Reasoning>
                )}

                {(() => {
                  const content = formattedMessageContent;

                  // Detect if content is pure JSON (starts with { or [)
                  const trimmedContent = content.trim();
                  if ((trimmedContent.startsWith('{') || trimmedContent.startsWith('[')) &&
                    (trimmedContent.endsWith('}') || trimmedContent.endsWith(']'))) {
                    try {
                      const parsed = JSON.parse(trimmedContent);
                      const formatted = JSON.stringify(parsed, null, 2);

                      return (
                        <div className="my-2">
                          <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                            </svg>
                            <span className="font-medium">{t('json.response')}</span>
                          </div>
                          <div className="overflow-hidden rounded-lg border border-border bg-muted">
                            <pre className="overflow-x-auto p-4">
                              <code className="block whitespace-pre font-mono text-sm text-foreground">
                                {formatted}
                              </code>
                            </pre>
                          </div>
                        </div>
                      );
                    } catch {
                      // Not valid JSON, fall through to normal rendering
                    }
                  }

                  // Normal rendering for non-JSON content
                  // One component for both states on purpose: swapping element
                  // types here remounted the whole reply the instant it finished.
                  return message.type === 'assistant' ? (
                    <StreamingMarkdown
                      content={content}
                      isStreaming={Boolean(message.isStreaming)}
                      className="chat-prose prose prose-sm prose-gray max-w-none font-serif dark:prose-invert"
                    />
                  ) : (
                    <div className="whitespace-pre-wrap">
                      <LinkifiedText text={String(content)} />
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Under a reply or a tool call alike; an export has no session to load them from. */}
            {imagePreviewPaths.length > 0 && !message.isStreaming && !isExporting && (
              <SessionImagePreviews paths={imagePreviewPaths} hideMissing={Boolean(message.isToolUse)} />
            )}
            {mediaPlayers.length > 0 && !message.isStreaming && !isExporting && (
              <SessionMediaPlayers media={mediaPlayers} />
            )}

            {/* Outside the branches on purpose: a provider can cite memory on a
                plain reply or on the plan card it turned that reply into. */}
            {Array.isArray(message.memoryCitations) && message.memoryCitations.length > 0 && (
              <MemoryCitations citations={message.memoryCitations} />
            )}

            {/* The rows of tool calls keep their small line: a tall one under each would push the replies apart. */}
            {isMobile && shouldShowAssistantCopyControl && !message.isToolUse ? (
              <MobileMessageActions content={assistantCopyContent} messageType="assistant" time={isGrouped ? '' : formattedTime} />
            ) : (shouldShowAssistantCopyControl || (hasFixedTime && !isGrouped)) && (
              <div className="mt-1 flex w-full items-center gap-2 text-[11px] text-muted-foreground/70">
                {shouldShowAssistantCopyControl && (
                  <MessageCopyControl content={assistantCopyContent} messageType="assistant" />
                )}
                {shouldShowAssistantCopyControl && (
                  <MessageSpeakControl content={assistantCopyContent} />
                )}
                {hasFixedTime && !isGrouped && <span>{formattedTime}</span>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

export default MessageComponent;

