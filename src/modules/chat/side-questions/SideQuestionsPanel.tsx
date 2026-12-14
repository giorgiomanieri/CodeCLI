import { ChevronDown, ChevronRight, Loader2, MessageCircleQuestion, SendHorizontal, X } from 'lucide-react';
import { memo, useCallback, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useAskSideQuestion, useDismissSideQuestion } from '@/modules/chat/hooks/useSideQuestions';
import {
  THREAD_UNAVAILABLE_ERROR,
  useSideQuestionThreads,
  type SideQuestionThread,
} from '@/modules/chat/side-questions/useSideQuestionThreads';
import { Markdown } from '@/modules/chat/transcript/Markdown';
import type { SideQuestion } from '@/shared/types';
import { Shimmer } from '@/shared/ui';
import { readUserPreference, writeUserPreference } from '@/shared/userSettings';

const DEFAULT_WIDTH = 360;
const MIN_WIDTH = 260;
const MAX_WIDTH = 640;

const clampWidth = (value: unknown): number => {
  const width = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_WIDTH;
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));
};

type SideQuestionsPanelProps = {
  /** The open session: the panel shows its threads only. */
  sessionId: string | null;
  /** The workspace's chat socket `sendMessage`, used to continue a thread. */
  sendMessage: (message: unknown) => void;
  isConnected: boolean;
  /** Hides the panel (the threads stay). */
  onClose: () => void;
};

/**
 * Rendered by WorkspaceMain to the right of the chat (also in split view) on
 * desktop: the open session's `/btw` threads, most recent first, each
 * continuable from its own small composer. Its width is set by dragging its
 * left edge and kept as a preference.
 */
function SideQuestionsPanel({ sessionId, sendMessage, isConnected, onClose }: SideQuestionsPanelProps) {
  const { t } = useTranslation('chat');
  const threads = useSideQuestionThreads(sessionId);
  const [width, setWidth] = useState(() => clampWidth(readUserPreference('sideQuestionsPanelWidth', DEFAULT_WIDTH)));
  const panelRef = useRef<HTMLElement>(null);

  const handleResizeStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    if (!panel) return;
    event.preventDefault();
    const right = panel.getBoundingClientRect().right;
    let latest = width;
    const handleMove = (moveEvent: PointerEvent) => {
      latest = clampWidth(right - moveEvent.clientX);
      setWidth(latest);
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      writeUserPreference('sideQuestionsPanelWidth', latest);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, [width]);

  return (
    <aside
      ref={panelRef}
      aria-label={t('sideQuestion.panel.title')}
      className="relative flex h-full min-h-0 shrink-0 flex-col border-l border-border bg-background"
      style={{ width }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('sideQuestion.panel.resize')}
        aria-valuenow={width}
        className="absolute inset-y-0 left-0 z-10 w-1 -translate-x-1/2 cursor-col-resize transition-colors hover:bg-primary/40"
        onPointerDown={handleResizeStart}
      />
      <div className="flex flex-shrink-0 items-center gap-1.5 border-b border-border/60 px-3 py-2">
        <MessageCircleQuestion className="h-4 w-4 flex-shrink-0 text-purple-500 dark:text-purple-400" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{t('sideQuestion.panel.title')}</h2>
        <button
          type="button"
          onClick={onClose}
          title={t('sideQuestion.panel.hide')}
          aria-label={t('sideQuestion.panel.hide')}
          className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2">
        {sessionId && threads.map((thread) => (
          <SideQuestionThreadView
            key={thread.threadId}
            sessionId={sessionId}
            thread={thread}
            sendMessage={sendMessage}
            isConnected={isConnected}
          />
        ))}
      </div>
    </aside>
  );
}

function SideQuestionTurn({ item }: { item: SideQuestion }) {
  const { t } = useTranslation('chat');
  const isPending = item.status === 'running' && !item.answer.trim();
  let answer: ReactNode;
  if (isPending) {
    answer = <Shimmer>{t('sideQuestion.pending')}</Shimmer>;
  } else if (item.status === 'error' && item.error === THREAD_UNAVAILABLE_ERROR) {
    answer = <p className="text-xs italic text-muted-foreground">{t('sideQuestion.panel.unavailable')}</p>;
  } else if (item.status === 'error' && !item.answer.trim()) {
    answer = <p className="text-xs italic text-muted-foreground">{item.error || t('sideQuestion.failed')}</p>;
  } else {
    answer = (
      <Markdown className="prose prose-sm prose-gray max-w-none font-serif dark:prose-invert">
        {item.answer}
      </Markdown>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="flex justify-end">
        <div
          dir="auto"
          className="max-w-[85%] break-words rounded-2xl rounded-br-md border border-border bg-muted px-3 py-1.5 font-serif text-sm text-foreground dark:bg-gray-800"
        >
          <Markdown breaks className="prose prose-sm max-w-none font-serif dark:prose-invert">
            {item.question}
          </Markdown>
        </div>
      </div>
      <div dir="auto" className="text-sm">{answer}</div>
    </div>
  );
}

/** One thread: its header (first question, a spinner while answering, close), its turns and its composer. */
const SideQuestionThreadView = memo(function SideQuestionThreadView({
  sessionId,
  thread,
  sendMessage,
  isConnected,
}: {
  sessionId: string;
  thread: SideQuestionThread;
  sendMessage: (message: unknown) => void;
  isConnected: boolean;
}) {
  const { t } = useTranslation('chat');
  const [isExpanded, setIsExpanded] = useState(true);
  const [draft, setDraft] = useState('');
  const askSideQuestion = useAskSideQuestion(sendMessage);
  const dismissSideQuestion = useDismissSideQuestion();
  const first = thread.questions[0];
  const canWrite = isConnected && !thread.isRunning && !thread.isUnavailable;

  const send = useCallback(() => {
    if (!canWrite || !draft.trim()) return;
    // The thread's own model keeps every turn on the same prompt cache.
    const asked = askSideQuestion(
      sessionId,
      draft,
      { model: first.model ?? undefined, threadId: thread.threadId },
      isConnected,
    );
    if (asked) setDraft('');
  }, [askSideQuestion, canWrite, draft, first.model, isConnected, sessionId, thread.threadId]);

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }, [send]);

  const closeThread = useCallback(() => {
    for (const item of thread.questions) {
      dismissSideQuestion(sessionId, item.id).catch((error: unknown) => {
        console.error('Failed to dismiss side question:', error);
      });
    }
  }, [dismissSideQuestion, sessionId, thread.questions]);

  return (
    <section className="rounded-lg border-l-2 border-l-purple-500 bg-purple-500/5 dark:border-l-purple-400 dark:bg-purple-400/10">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          onClick={() => setIsExpanded((current) => !current)}
          aria-expanded={isExpanded}
          className="flex min-w-0 flex-1 items-center gap-1 text-left text-xs text-muted-foreground hover:text-foreground"
        >
          {isExpanded ? <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" />}
          <span className="min-w-0 flex-1 truncate" dir="auto">{first.question}</span>
        </button>
        {thread.isRunning && (
          <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-purple-500" aria-label={t('sideQuestion.pending')} />
        )}
        <button
          type="button"
          onClick={closeThread}
          title={t('sideQuestion.panel.closeThread')}
          aria-label={t('sideQuestion.panel.closeThread')}
          className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {isExpanded && (
        <div className="space-y-3 px-3 pb-2">
          {thread.questions.map((item) => <SideQuestionTurn key={item.id} item={item} />)}
          {thread.isUnavailable && !thread.isRunning && (
            <p className="text-xs text-muted-foreground">{t('sideQuestion.panel.unavailable')}</p>
          )}
          <div className="flex items-end gap-1">
            <textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
              disabled={!canWrite}
              rows={1}
              aria-label={t('sideQuestion.panel.continueLabel')}
              placeholder={t('sideQuestion.panel.continuePlaceholder')}
              className="min-h-8 min-w-0 flex-1 resize-y rounded-md border border-border bg-background px-2 py-1 text-sm disabled:opacity-60"
            />
            <button
              type="button"
              onClick={send}
              disabled={!canWrite || !draft.trim()}
              title={t('sideQuestion.panel.send')}
              aria-label={t('sideQuestion.panel.send')}
              className="rounded-md p-1.5 text-primary transition-colors hover:bg-accent disabled:opacity-40"
            >
              <SendHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
});

export default memo(SideQuestionsPanel);
