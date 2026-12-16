import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { isTypedAnswerOption } from '@/modules/chat/utils/terminalDialogText';
import type { ShellInputBridge, TuiDialog } from '@/shared/types';

const NO_SUBSCRIPTION = () => undefined;

/** A request reaches the chat through a hook, a moment after the terminal drew it. */
const CARD_DELAY_MS = 2000;
/** Longer for a question: its card has everything to answer it, so the terminal's copy only stands in for a lost one. */
const QUESTION_CARD_DELAY_MS = 5000;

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
 * terminal's copy would take that one away: with the hooks at work a dialog is
 * shown only once its card had the time to come, or the terminal to take the
 * answer given there. One still open after that has no card any more (its hook
 * ended, or the answer was left to the terminal): hidden, it would hold every
 * message written in the chat with nothing to say why. Without the hooks the
 * terminal's dialog is all there is, shown at once.
 */
export function useUncoveredTerminalDialog(
  dialog: TuiDialog | null,
  { hasCard, hooksReport }: { hasCard: boolean; hooksReport: boolean },
): TuiDialog | null {
  const waitingId = dialog && !hasCard ? dialog.id : null;
  const delayMs = dialog?.options.some((option) => isTypedAnswerOption(option.label)) ? QUESTION_CARD_DELAY_MS : CARD_DELAY_MS;
  const [settledId, setSettledId] = useState<string | null>(null);
  useEffect(() => {
    if (!waitingId) {
      setSettledId(null);
      return undefined;
    }
    const timer = setTimeout(() => setSettledId(waitingId), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs, waitingId]);
  return waitingId && (!hooksReport || settledId === waitingId) ? dialog : null;
}
