import express from 'express';

import { secretsMatch } from '@/shared/utils.js';

import { permissionRequestEvent, type ClaudeHooksRegistry } from './claude-hooks.registry.js';

export type ClaudeHooksRouterDependencies = {
  getToken: () => string;
  registry: ClaudeHooksRegistry;
  /** Maps the session id Claude Code puts in hook input to the app's session id, or null when unknown. */
  resolveAppSessionId: (claudeSessionId: string) => string | null;
};

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopbackAddress(address: string | undefined): boolean {
  return typeof address === 'string' && LOOPBACK.has(address);
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * `/api/claude-hooks`: called by the `cloudcli-claude-hook` script that
 * Claude Code runs for its Notification, PermissionRequest and tool-activity
 * hooks. Loopback
 * only, guarded by the local hook token rather than the user's session.
 */
export function createClaudeHooksRouter(deps: ClaudeHooksRouterDependencies) {
  const router = express.Router();

  router.use((req, res, next) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Loopback only.' });
      return;
    }
    const token = str(req.headers['x-cloudcli-hook-token']);
    if (!token || !secretsMatch(token, deps.getToken())) {
      res.status(401).json({ error: 'Invalid hook token.' });
      return;
    }
    next();
  });

  router.post('/notification', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = deps.resolveAppSessionId(str(body.session_id));
    if (sessionId && deps.registry.hasWatcher(sessionId)) {
      deps.registry.sendToWatchers(sessionId, {
        kind: 'terminal_attention',
        sessionId,
        notificationType: str(body.notification_type),
        message: str(body.message),
        timestamp: Date.now(),
      });
    }
    res.status(204).end();
  });

  // PreToolUse / PostToolUse / PostToolUseFailure / Stop / StopFailure /
  // SessionEnd: answered at once and never with a decision, so the tool is
  // never held. The registry keeps the watched session's status line.
  router.post('/tool-activity', (req, res) => {
    res.status(204).end();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = deps.resolveAppSessionId(str(body.session_id));
    if (!sessionId) return;
    const event = str(body.hook_event_name);
    const toolUseId = str(body.tool_use_id);
    if (event === 'PreToolUse') {
      if (toolUseId) deps.registry.toolStarted(sessionId, toolUseId, str(body.tool_name) || 'Tool');
    } else if (event === 'PostToolUse' || event === 'PostToolUseFailure') {
      if (toolUseId) deps.registry.toolFinished(sessionId, toolUseId);
    } else if (event === 'Stop' || event === 'StopFailure' || event === 'SessionEnd') {
      deps.registry.endToolActivity(sessionId);
    }
  });

  router.post('/permission-request', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = deps.resolveAppSessionId(str(body.session_id));
    if (!sessionId || !deps.registry.hasWatcher(sessionId)) {
      res.json({ decision: null });
      return;
    }

    const toolName = str(body.tool_name) || 'UnknownTool';
    const { requestId, decision } = deps.registry.openPermission({ sessionId, toolName, input: body.tool_input });

    // The hook was killed (Esc in the TUI, its timeout) before anyone answered.
    res.on('close', () => {
      if (!res.writableEnded && deps.registry.isHookRequest(requestId)) {
        deps.registry.cancelPermission(requestId);
        deps.registry.sendToWatchers(sessionId, { kind: 'permission_cancelled', sessionId, requestId });
      }
    });

    deps.registry.sendToWatchers(sessionId, permissionRequestEvent(requestId, { sessionId, toolName, input: body.tool_input }));

    const result = await decision;
    if (!res.writableEnded && !res.destroyed) res.json({ decision: result });
  });

  return router;
}
