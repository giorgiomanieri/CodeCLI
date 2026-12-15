/**
 * Groups a session's side questions into threads for the side questions
 * panel. A thread is every question sharing a `threadId` (the id of its
 * first question), oldest question first; the store stays the single source
 * of truth, so nothing here holds state of its own.
 */

import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { sideQuestionStore, useSideQuestions } from '@/modules/chat/hooks/useSideQuestions';
import type { SideQuestion } from '@/shared/types';

/**
 * The server's refusal for a thread it no longer holds (it keeps threads in
 * memory only, so a restart loses them). Matched to tell the person the
 * thread cannot be continued instead of showing a bare failure.
 */
export const THREAD_UNAVAILABLE_ERROR = 'This thread is no longer available';

export type SideQuestionThread = {
  threadId: string;
  /** Oldest first. */
  questions: SideQuestion[];
  /** The last question is still being answered: the thread takes no new one yet. */
  isRunning: boolean;
  /** The server no longer holds the thread, so it cannot be continued. */
  isUnavailable: boolean;
  /** `createdAt` of the thread's newest question, for "most recent first". */
  updatedAt: string;
};

const threadIdOf = (item: SideQuestion): string => item.threadId || item.id;

/** A session's side questions as threads, most recently active first. */
export function groupSideQuestionThreads(items: SideQuestion[]): SideQuestionThread[] {
  const byThread = new Map<string, SideQuestion[]>();
  for (const item of items) {
    const threadId = threadIdOf(item);
    const list = byThread.get(threadId);
    if (list) list.push(item);
    else byThread.set(threadId, [item]);
  }
  const threads = [...byThread.entries()].map(([threadId, questions]): SideQuestionThread => {
    const last = questions[questions.length - 1];
    return {
      threadId,
      questions,
      isRunning: last.status === 'running',
      isUnavailable: questions.some((item) => item.status === 'error' && item.error === THREAD_UNAVAILABLE_ERROR),
      updatedAt: last.createdAt,
    };
  });
  return threads.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

/** The open session's threads; an absent session has none. */
export function useSideQuestionThreads(sessionId: string | null): SideQuestionThread[] {
  const items = useSideQuestions(sessionId);
  return useMemo(() => groupSideQuestionThreads(items), [items]);
}

function countThreads(sessionId: string | null): number {
  if (!sessionId) return 0;
  return new Set(sideQuestionStore.forSession(sessionId).map(threadIdOf)).size;
}

/**
 * How many threads the session has. A number, not the list, so the
 * workspace header re-renders when a thread opens or closes, not on every
 * streamed piece of an answer.
 */
export function useSideQuestionThreadCount(sessionId: string | null): number {
  return useSyncExternalStore(sideQuestionStore.subscribe, () => countThreads(sessionId));
}

/** Calls `onThreadStarted` each time this tab starts a new thread in `sessionId`, while `enabled`. */
export function useOnSideQuestionThreadStarted(
  sessionId: string | null,
  enabled: boolean,
  onThreadStarted: () => void,
): void {
  useEffect(() => {
    if (!enabled || !sessionId) return undefined;
    return sideQuestionStore.onThreadStarted((startedIn) => {
      if (startedIn === sessionId) onThreadStarted();
    });
  }, [enabled, onThreadStarted, sessionId]);
}

/**
 * Where side questions are drawn. `inPanel`: the asides live in the panel
 * and leave the transcript (desktop only; on mobile there is no room for a
 * panel, so they stay in the transcript as before). `visible`: the panel is
 * on screen now — open, beside a visible chat, with a thread to show, or asked
 * for with the composer's side chat button, which opens it empty and on mobile too.
 */
export function resolveSideQuestionsPanel(input: {
  isMobile: boolean;
  isChatVisible: boolean;
  isOpen: boolean;
  threadCount: number;
  /** The side chat button was pressed in this session. */
  isRequested?: boolean;
}): { inPanel: boolean; visible: boolean } {
  const inPanel = !input.isMobile;
  return { inPanel, visible: input.isChatVisible && (input.isRequested === true || (inPanel && input.isOpen && input.threadCount > 0)) };
}
