import type { ClaudeHooksRegistry, HookDecision, WatcherClient } from './claude-hooks.registry.js';

export const DENIED_FROM_CHAT_MESSAGE = "Negato dall'utente dalla chat";

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * The rules "Consenti sempre" adds: Claude Code's own suggestions for this
 * request (what its "don't ask again" would add), else one rule for the tool
 * (for Bash, for the exact command). A rule never goes to the user's own
 * settings file: what would land there goes to the project's local settings.
 */
function alwaysAllowRules(request: { toolName: string; input: unknown; permissionSuggestions?: unknown[] }): unknown[] {
  const suggestions = (request.permissionSuggestions ?? []).filter(isPlainObject);
  if (suggestions.length > 0) {
    return suggestions.map((suggestion) => (suggestion.destination === 'userSettings'
      ? { ...suggestion, destination: 'localSettings' }
      : suggestion));
  }
  const command = isPlainObject(request.input) && typeof request.input.command === 'string' ? request.input.command.trim() : '';
  const rule = request.toolName === 'Bash' && command
    ? { toolName: 'Bash', ruleContent: command }
    : { toolName: request.toolName };
  return [{ type: 'addRules', rules: [rule], behavior: 'allow', destination: 'localSettings' }];
}

/** The chat's answer as a hook decision: an allow may carry the tool's new input, a deny the user's text. */
function decisionFromChat(
  data: Record<string, unknown>,
  request: { toolName: string; input: unknown; permissionSuggestions?: unknown[] } | null,
): HookDecision {
  if (data.allow) {
    const allow: HookDecision = isPlainObject(data.updatedInput)
      ? { behavior: 'allow', updatedInput: data.updatedInput }
      : { behavior: 'allow' };
    if (data.alwaysAllow === true && request) allow.updatedPermissions = alwaysAllowRules(request);
    return allow;
  }
  const message = typeof data.message === 'string' ? data.message.trim() : '';
  return { behavior: 'deny', message: message || DENIED_FROM_CHAT_MESSAGE };
}

/** `terminal-hooks.watch` { sessionId: string | null, viewingSubagent?: boolean }: the session this client shows in split view, or whose subagent it shows. */
export function handleTerminalHooksWatch(
  registry: ClaudeHooksRegistry,
  client: WatcherClient,
  data: Record<string, unknown>,
): void {
  const sessionId = typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : null;
  registry.watchSession(client, sessionId, { viewingSubagent: data.viewingSubagent === true });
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
  const decision: HookDecision | null = data.deferToTerminal === true
    ? null
    : decisionFromChat(data, registry.getRequest(requestId));
  if (registry.resolvePermission(requestId, decision) && sessionId) {
    registry.sendToWatchers(sessionId, { kind: 'permission_resolved', sessionId, requestId });
  }
  return true;
}
