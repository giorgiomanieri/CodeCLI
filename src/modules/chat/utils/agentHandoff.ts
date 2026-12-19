import type { ChatMessage } from '@/shared/types';

/**
 * Words an agent uses to say its plan limit is reached. A turn that only says
 * this has written no handoff, though it reads like a reply.
 */
const LIMIT_NOTICE = /usage limit reached|hit your (?:usage )?limit|rate limit (?:reached|exceeded)|you've reached your|limit will reset|out of (?:tokens|credits)|quota exceeded|insufficient (?:quota|credits)/i;
/** A real handoff is longer than any limit notice; only shorter replies are checked for one. */
const LIMIT_NOTICE_MAX_CHARS = 600;

/**
 * Whether a short reply or error only says that the agent's plan limit is
 * reached. Used here and by chat's ChatInterface, which skips asking an agent
 * that has run out for a handoff.
 */
export function isLimitNotice(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && trimmed.length <= LIMIT_NOTICE_MAX_CHARS && LIMIT_NOTICE.test(trimmed);
}

/**
 * Whether the latest thing the agent said, since `fromIndex`, is a notice that
 * its limit is reached: its tokens ran out before the agent switch. Used by
 * chat's ChatInterface.
 */
export function endsWithLimitNotice(messages: ChatMessage[], fromIndex = 0): boolean {
  for (let index = messages.length - 1; index >= fromIndex; index -= 1) {
    const message = messages[index];
    if (message.type === 'user') return false;
    if (message.type === 'error' || isSpokenReply(message)) return isLimitNotice(String(message.content ?? ''));
  }
  return false;
}

/** A reply the agent said in words: not a tool call, not its thinking. */
export function isSpokenReply(message: ChatMessage): boolean {
  return message.type === 'assistant'
    && !message.isToolUse
    && !message.isThinking
    && typeof message.content === 'string'
    && message.content.trim().length > 0;
}

/**
 * The handoff the agent wrote in answer to `prompt`, or null when it wrote
 * none: the prompt is not in the transcript, the turn ended in an error, said
 * nothing, or only said that the agent's limit is reached. Used by chat's
 * ChatInterface when it moves a session to another agent; on null the new
 * agent reads the transcript itself instead.
 */
export function readHandoffReply(messages: ChatMessage[], prompt: string): string | null {
  let promptIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.type === 'user' && String(message.content ?? '').trim() === prompt.trim()) {
      promptIndex = index;
      break;
    }
  }
  if (promptIndex < 0) return null;

  const answer = messages.slice(promptIndex + 1);
  if (answer.some((message) => message.type === 'error')) return null;
  const text = answer.filter(isSpokenReply).map((message) => String(message.content).trim()).join('\n\n');
  if (!text) return null;
  if (isLimitNotice(text)) return null;
  return text;
}
