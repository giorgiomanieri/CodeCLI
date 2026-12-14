/**
 * What the chat socket keeps while it is closed, to send once it opens again: only answers to
 * cards (`chat.permission-response`), which would otherwise be lost while the card disappears.
 * A second answer to the same request replaces the first.
 */
const KEPT_TYPES = new Set(['chat.permission-response']);

type KeptMessage = { type: string; requestId?: unknown };

const isKeptMessage = (message: unknown): message is KeptMessage => (
  typeof message === 'object'
  && message !== null
  && typeof (message as { type?: unknown }).type === 'string'
  && KEPT_TYPES.has((message as { type: string }).type)
);

export function createSocketOutbox() {
  let kept: KeptMessage[] = [];
  return {
    /** Keeps the message when it is one worth sending later; false when it is not kept. */
    keep(message: unknown): boolean {
      if (!isKeptMessage(message)) return false;
      kept = kept.filter((other) => other.requestId === undefined || other.requestId !== message.requestId);
      kept.push(message);
      return true;
    },
    /** Sends what was kept, in order, and forgets it. */
    flush(send: (message: unknown) => void): void {
      const pending = kept;
      kept = [];
      pending.forEach((message) => send(message));
    },
  };
}
