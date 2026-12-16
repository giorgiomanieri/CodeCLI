import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import type { ShellInputBridge, TuiDialog } from '@/shared/types';

const NO_SUBSCRIPTION = () => undefined;

/** The free answer Claude Code adds to the options of every AskUserQuestion, and to no other dialog. */
const QUESTION_OPTION = /^Type something/;
/** A request reaches the chat through a hook, a moment after the terminal drew it. */
const CARD_DELAY_MS = 2000;

/**
 * Used by ChatInterface: the dialog the hidden Claude Code terminal waits on, if any, and how to
 * answer it from the chat.
 */
export function useTerminalDialog(bridge: ShellInputBridge | null): {
  dialog: TuiDialog | null;
  answer: (dialogId: string, optionIndex: number | null) => Promise<boolean>;
} {
  const subscribe = useCallback(
    (listener: () => void) => bridge?.subscribe(listener) ?? NO_SUBSCRIPTION,
    [bridge],
  );
  const dialog = useSyncExternalStore(subscribe, () => bridge?.getTuiState?.()?.dialog ?? null);
  const answer = useCallback(
    (dialogId: string, optionIndex: number | null) => bridge?.answerDialog?.(dialogId, optionIndex) ?? Promise.resolve(false),
    [bridge],
  );
  return { dialog, answer };
}

/**
 * Used by ChatInterface: the dialog to show as a card of its own, or null. What
 * the hooks bring to the chat has a card there already, and answering the
 * terminal's copy would take that one away: with the hooks at work a question
 * is never shown twice, and any other dialog only once its card had the time
 * to come. Without them the terminal's dialog is all there is, shown at once.
 */
export function useUncoveredTerminalDialog(
  dialog: TuiDialog | null,
  { hasCard, hooksReport }: { hasCard: boolean; hooksReport: boolean },
): TuiDialog | null {
  const isCovered = hasCard || (hooksReport && Boolean(dialog?.options.some((option) => QUESTION_OPTION.test(option.label))));
  const waitingId = dialog && !isCovered ? dialog.id : null;
  const [settledId, setSettledId] = useState<string | null>(null);
  useEffect(() => {
    if (!waitingId) {
      setSettledId(null);
      return undefined;
    }
    const timer = setTimeout(() => setSettledId(waitingId), CARD_DELAY_MS);
    return () => clearTimeout(timer);
  }, [waitingId]);
  return waitingId && (!hooksReport || settledId === waitingId) ? dialog : null;
}
