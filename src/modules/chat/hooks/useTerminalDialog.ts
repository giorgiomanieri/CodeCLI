import { useCallback, useSyncExternalStore } from 'react';

import type { ShellInputBridge, TuiDialog } from '@/shared/types';

const NO_SUBSCRIPTION = () => undefined;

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
