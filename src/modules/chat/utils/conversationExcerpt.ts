import type { ChatMessage } from '@/shared/types';

/** How many of the latest exchanges a new session under another agent is given. */
const EXCERPT_MESSAGES = 6;
/** A long reply is cut to this many characters, so the draft stays readable. */
const EXCERPT_MESSAGE_CHARS = 1200;

/**
 * The latest things said in a session, as text another agent can read: the
 * person's messages and the replies, without tool calls, thinking or tool
 * output. Used by chat's ChatInterface when the model menu starts a new
 * session under another agent, which cannot read this session's history.
 */
export function buildConversationExcerpt(
  messages: ChatMessage[],
  names: { user: string; assistant: string },
): string {
  const spoken = messages.filter((message) => (
    (message.type === 'user' || message.type === 'assistant')
    && !message.isToolUse
    && !message.isThinking
    && typeof message.content === 'string'
    && message.content.trim()
  ));
  return spoken.slice(-EXCERPT_MESSAGES).map((message) => {
    const text = (message.content as string).trim();
    const clipped = text.length > EXCERPT_MESSAGE_CHARS ? `${text.slice(0, EXCERPT_MESSAGE_CHARS).trimEnd()}…` : text;
    return `**${message.type === 'user' ? names.user : names.assistant}:** ${clipped}`;
  }).join('\n\n');
}
