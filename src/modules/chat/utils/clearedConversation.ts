import type { ChatMessage } from '@/shared/types';

/** Where the last context clear stands in the list, or -1. */
export const lastClearIndex = (messages: ChatMessage[]): number => (
  messages.reduce((found, message, index) => (message.contextCleared ? index : found), -1)
);

/**
 * Names one clear of one session, so showing the conversation before it lasts
 * until the next clear. Null when the list holds no clear. Used by
 * useChatSessionState.
 */
export function clearKey(sessionId: string | null, messages: ChatMessage[]): string | null {
  const index = lastClearIndex(messages);
  return index < 0 ? null : `${sessionId} ${new Date(messages[index].timestamp).getTime()}`;
}
