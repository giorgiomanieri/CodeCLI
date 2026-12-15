import type { SessionSlot } from '@/modules/chat/hooks/useSessionStore';
import type { NormalizedMessage } from '@/shared/types';

const countSent = (messages: NormalizedMessage[]) =>
  messages.filter((message) => message.kind === 'text' && message.role === 'user' && !message.isLocalCommand).length;

/**
 * The turn a session is at: the messages sent so far, those not yet in the
 * server's transcript included. Undefined while older pages are missing and the
 * server did not count them. Used by ChatInterface for the composer.
 */
export function readSessionTurn(slot: SessionSlot | undefined): number | undefined {
  if (!slot) return undefined;
  if (slot.userTurns !== undefined) return slot.userTurns + countSent(slot.realtimeMessages);
  return slot.hasMore ? undefined : countSent(slot.merged);
}
