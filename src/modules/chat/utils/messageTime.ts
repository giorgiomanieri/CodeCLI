import type { ChatMessage } from '@/shared/types';

/**
 * When a message was written, in the reader's language: the time alone for
 * today, the day with it for any other. Empty when the timestamp cannot be
 * read. Used by MessageComponent.
 */
export function formatMessageTime(timestamp: ChatMessage['timestamp'], language?: string, now: Date = new Date()): string {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const isToday = date.toDateString() === now.toDateString();
  return new Intl.DateTimeFormat(language, {
    ...(isToday ? {} : { day: 'numeric', month: 'short' }),
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
