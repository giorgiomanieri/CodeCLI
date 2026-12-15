import { getToolInputPreview } from '@/modules/chat/utils/toolGrouping';
import type { ChatMessage } from '@/shared/types';

/** What the agent does right now: its name, what it works on ('' when unknown), when it began, in ms since the epoch, and the call's id when it is one of the transcript. */
export type RunningOperation = { toolName: string; detail: string; since: number; toolId?: string };

/** Claude Code's way to wait for a script it already started: the script is what runs. */
const WAITING_TOOL = 'Poll';

const toOperation = (message: ChatMessage, toolName: string): RunningOperation => ({
  toolName,
  detail: oneLine(getToolInputPreview(message)),
  since: new Date(message.timestamp).getTime(),
  toolId: message.toolId,
});

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The tool call still without a result at the end of the transcript, or null
 * while the agent thinks or writes. Used by ChatInterface for the status line
 * above the composer.
 */
export function findRunningOperation(messages: ChatMessage[]): RunningOperation | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    // A message sent while the tool runs comes after it, and does not end it.
    if (message.isThinking || message.type === 'user') continue;
    if (!message.isToolUse || !message.toolName || message.toolResult) return null;
    if (message.toolName !== WAITING_TOOL) {
      return toOperation(message, message.toolName);
    }
    for (let earlier = index - 1; earlier >= 0; earlier -= 1) {
      const started = messages[earlier];
      if (started.isToolUse && started.toolName && started.toolName !== WAITING_TOOL) {
        return toOperation(started, started.toolName);
      }
    }
    return { ...toOperation(message, message.toolName), detail: '' };
  }
  return null;
}
