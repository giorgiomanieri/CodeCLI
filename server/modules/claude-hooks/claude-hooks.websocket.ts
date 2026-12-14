import type { ClaudeHooksRegistry, HookDecision, WatcherClient } from './claude-hooks.registry.js';

export const DENIED_FROM_CHAT_MESSAGE = "Negato dall'utente dalla chat";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The chat's answer as a hook decision: an allow may carry the tool's new input, a deny the user's text. */
function decisionFromChat(data: Record<string, unknown>): HookDecision {
  if (data.allow) {
    return isPlainObject(data.updatedInput) ? { behavior: 'allow', updatedInput: data.updatedInput } : { behavior: 'allow' };
  }
  const message = typeof data.message === 'string' ? data.message.trim() : '';
  return { behavior: 'deny', message: message || DENIED_FROM_CHAT_MESSAGE };
}

/** `terminal-hooks.watch` { sessionId: string | null }: the session this client shows in split view. */
export function handleTerminalHooksWatch(
  registry: ClaudeHooksRegistry,
  client: WatcherClient,
  data: Record<string, unknown>,
): void {
  const sessionId = typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : null;
  registry.watchSession(client, sessionId);
}

/**
 * Answers a hook-held permission from `chat.permission-response`. Returns false
 * when the id is not a hook request, so the caller hands it to the chat runtime.
 */
export function handleHookPermissionResponse(registry: ClaudeHooksRegistry, data: Record<string, unknown>): boolean {
  const requestId = typeof data.requestId === 'string' ? data.requestId : '';
  if (!requestId || !registry.isHookRequest(requestId)) {
    return false;
  }
  const sessionId = registry.getRequestSession(requestId);
  const decision: HookDecision | null = data.deferToTerminal === true ? null : decisionFromChat(data);
  if (registry.resolvePermission(requestId, decision) && sessionId) {
    registry.sendToWatchers(sessionId, { kind: 'permission_resolved', sessionId, requestId });
  }
  return true;
}
