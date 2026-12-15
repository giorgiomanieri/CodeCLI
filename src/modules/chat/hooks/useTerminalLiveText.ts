import { useCallback, useMemo, useSyncExternalStore } from 'react';

import type { ChatMessage, ShellInputBridge } from '@/shared/types';

const NO_SUBSCRIPTION = () => undefined;
/** The terminal shows only its last texts, so an older reply with the same words is another one. Tool calls do not count. */
const COMPARED_TEXTS = 40;
const COMPARED_LENGTH = 40;

// Letters and digits only: the terminal draws Markdown without its marks and wraps it.
const toWords = (text: string) => text.replace(/\]\([^)]*\)/g, ']').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** Whether the transcript already holds the text on the terminal's screen. Exported for this module's tests. */
export function isInTranscript(liveText: string, messages: ChatMessage[]): boolean {
  const start = toWords(liveText).slice(0, COMPARED_LENGTH);
  return messages
    .filter((message) => message.type === 'assistant' && !message.isToolUse && Boolean(message.content))
    .slice(-COMPARED_TEXTS)
    .some((message) => toWords(message.content ?? '').startsWith(start));
}

/**
 * Used by ChatInterface: what Claude has written in the terminal and the
 * transcript does not have yet. Null once it has it, or with no terminal.
 */
export function useTerminalLiveText(bridge: ShellInputBridge | null, messages: ChatMessage[]): string | null {
  const subscribe = useCallback(
    (listener: () => void) => bridge?.subscribe(listener) ?? NO_SUBSCRIPTION,
    [bridge],
  );
  const liveText = useSyncExternalStore(subscribe, () => bridge?.getTuiState?.()?.liveText ?? null);
  return useMemo(() => (liveText && !isInTranscript(liveText, messages) ? liveText : null), [liveText, messages]);
}
