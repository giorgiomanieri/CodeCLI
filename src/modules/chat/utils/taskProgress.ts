import { parseToolPayload } from '@/modules/chat/utils/messageTransforms';
import type { ChatMessage, TodoItem } from '@/shared/types';

/** The agent's list of activities, and whether a message was sent after it, which may have left it behind. */
export type TaskProgress = { todos: TodoItem[]; isFollowed: boolean };

const isTodoItem = (value: unknown): value is TodoItem => {
  const todo = value as Partial<TodoItem> | null;
  return typeof todo === 'object' && todo !== null && typeof todo.content === 'string' && typeof todo.status === 'string';
};

/**
 * The latest list of activities in the transcript, or null without one. Every
 * provider's list arrives as a TodoWrite call with the whole list (see the
 * server's message-unification). Used by ChatInterface for the bar above the
 * composer.
 */
export function findTaskProgress(messages: ChatMessage[]): TaskProgress | null {
  let isFollowed = false;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.type === 'user') isFollowed = true;
    if (!message.isToolUse || message.toolName !== 'TodoWrite') continue;
    const todos = (parseToolPayload(message.toolInput) as { todos?: unknown } | null)?.todos;
    if (!Array.isArray(todos)) continue;
    const valid = todos.filter(isTodoItem);
    return valid.length > 0 ? { todos: valid, isFollowed } : null;
  }
  return null;
}
