import express from 'express';

import { secretsMatch } from '@/shared/utils.js';

import { sessionActivityTracker, type ActivityTracker } from './claude-hooks.activity.js';
import { permissionRequestEvent, type ClaudeHooksRegistry } from './claude-hooks.registry.js';
import { HOOK_TOKEN_HEADER, LEGACY_HOOK_TOKEN_HEADER, PERMISSION_TIMEOUT_MS } from './hook-cli.js';

/**
 * How long the server keeps a hook request open: a little longer than the hook
 * waits for it (hook-cli PERMISSION_TIMEOUT_MS), so normally the hook gives up
 * first and the request closes as expired.
 */
export const PERMISSION_PENDING_TIMEOUT_MS = PERMISSION_TIMEOUT_MS + 5000;
// A hook that closes this close to its timeout gave up waiting: the question expired.
const EXPIRY_MARGIN_MS = 15000;

export type ClaudeHooksRouterDependencies = {
  getToken: () => string;
  registry: ClaudeHooksRegistry;
  /**
   * Maps the session id Claude Code puts in hook input to the app's session id,
   * or null when unknown. `appSessionId` is the id the app gave the terminal
   * (CODECLI_APP_SESSION_ID, sent by the hook): it names the session when
   * Claude runs under an id the app does not know yet (after /clear, or a
   * resume that fell back to a new session).
   */
  resolveAppSessionId: (claudeSessionId: string, appSessionId?: string) => string | null;
  /** A SessionEnd hook with its reason (`clear` after /clear): the resolver then expects the session's next new id. */
  noteSessionEnd?: (claudeSessionId: string, reason: string) => void;
  /** A SessionStart hook with its source (`clear` after /clear) and the terminal's app session id. */
  noteSessionStart?: (claudeSessionId: string, source: string, appSessionId?: string) => void;
  /** A permission request arrived for a session nobody watches: tell the person (desktop / push). */
  notifyUnwatched?: (sessionId: string, toolName: string) => void;
  /** The same for the paired phones, also for a turn that ended with a question: as soon as nobody is at the session, if it still waits. */
  notifyPhone?: (sessionId: string, event: { kind: 'permission'; toolName: string } | { kind: 'question' }) => void;
  /**
   * A hook event of the session (a prompt, a tool started or ended, a stop) or a permission request
   * answered or closed: its terminal is not in a selection dialog any more.
   */
  onHookEvent?: (sessionId: string) => void;
  /** Tests shorten it. */
  pendingTimeoutMs?: number;
  /** What each session's agent is doing; the server's own tracker unless a test brings one. */
  activity?: ActivityTracker;
};

/** `GET /api/claude-hooks/activity`: every session that is not idle, for a client that just connected. Mounted behind the user's login. */
export function createClaudeHooksActivityRouter(activity: ActivityTracker = sessionActivityTracker) {
  const router = express.Router();
  router.get('/', (_req, res) => {
    res.json(activity.snapshot());
  });
  return router;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopbackAddress(address: string | undefined): boolean {
  return typeof address === 'string' && LOOPBACK.has(address);
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * `/api/claude-hooks`: called by the `codecli-claude-hook` script that
 * Claude Code runs for its Notification, PermissionRequest and tool-activity
 * hooks. Loopback
 * only, guarded by the local hook token rather than the user's session.
 */
export function createClaudeHooksRouter(deps: ClaudeHooksRouterDependencies) {
  const router = express.Router();
  const activity = deps.activity ?? sessionActivityTracker;
  const pendingTimeoutMs = deps.pendingTimeoutMs ?? PERMISSION_PENDING_TIMEOUT_MS;
  const resolveSession = (body: Record<string, unknown>) =>
    deps.resolveAppSessionId(str(body.session_id), str(body.app_session_id) || undefined);

  // The question each session's last turn ended with, while nobody is told of it yet.
  const heldQuestions = new Map<string, symbol>();

  /**
   * Rings the phone, or waits while someone is at the session: they may leave without answering, and
   * then the phone is the only way to reach them. `isOpen` says whether the question still waits.
   */
  const notifyPhone = (
    sessionId: string,
    event: Parameters<NonNullable<ClaudeHooksRouterDependencies['notifyPhone']>>[1],
    isOpen: () => boolean,
  ) => {
    if (!isOpen()) return;
    const waitMs = deps.registry.inUseForMs(sessionId);
    if (waitMs > 0) {
      setTimeout(() => notifyPhone(sessionId, event, isOpen), waitMs).unref();
      return;
    }
    try {
      deps.notifyPhone?.(sessionId, event);
    } catch (error) {
      console.error('[claude-hooks] phone notification failed:', error instanceof Error ? error.message : error);
    }
  };

  router.use((req, res, next) => {
    if (!isLoopbackAddress(req.socket.remoteAddress)) {
      res.status(403).json({ error: 'Loopback only.' });
      return;
    }
    // The old header name too: a hook installed before the rename still sends it.
    const token = str(req.headers[HOOK_TOKEN_HEADER]) || str(req.headers[LEGACY_HOOK_TOKEN_HEADER]);
    if (!token || !secretsMatch(token, deps.getToken())) {
      res.status(401).json({ error: 'Invalid hook token.' });
      return;
    }
    next();
  });

  router.post('/notification', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = resolveSession(body);
    if (sessionId) activity.notified(sessionId);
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
  // SessionEnd / SessionStart: answered at once and never with a decision, so the tool is
  // never held. The registry keeps the watched session's status line.
  router.post('/tool-activity', (req, res) => {
    res.status(204).end();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const event = str(body.hook_event_name);
    if (event === 'SessionEnd') {
      try {
        deps.noteSessionEnd?.(str(body.session_id), str(body.reason));
      } catch (error) {
        console.error('[claude-hooks] SessionEnd bookkeeping failed:', error instanceof Error ? error.message : error);
      }
    }
    if (event === 'SessionStart') {
      try {
        deps.noteSessionStart?.(str(body.session_id), str(body.source), str(body.app_session_id) || undefined);
      } catch (error) {
        console.error('[claude-hooks] SessionStart bookkeeping failed:', error instanceof Error ? error.message : error);
      }
    }
    const sessionId = resolveSession(body);
    if (!sessionId) return;
    deps.onHookEvent?.(sessionId);
    const toolUseId = str(body.tool_use_id);
    // The turn's question is answered, or another turn's end decides.
    if (event === 'UserPromptSubmit' || event === 'Stop' || event === 'StopFailure' || event === 'SessionEnd') heldQuestions.delete(sessionId);
    if (event === 'UserPromptSubmit') {
      activity.prompt(sessionId);
    } else if (event === 'PreToolUse') {
      if (toolUseId) {
        deps.registry.toolStarted(sessionId, toolUseId, str(body.tool_name) || 'Tool');
        activity.toolStarted(sessionId, toolUseId, str(body.tool_name) || 'Tool');
      }
    } else if (event === 'PostToolUse' || event === 'PostToolUseFailure') {
      if (toolUseId) {
        deps.registry.toolFinished(sessionId, toolUseId);
        activity.toolFinished(sessionId, toolUseId);
      }
    } else if (event === 'Stop' || event === 'StopFailure') {
      deps.registry.endToolActivity(sessionId);
      activity.stopped(sessionId);
      if (event === 'Stop' && body.asks === true) {
        const question = Symbol('question');
        heldQuestions.set(sessionId, question);
        notifyPhone(sessionId, { kind: 'question' }, () => heldQuestions.get(sessionId) === question);
      }
    } else if (event === 'SessionEnd') {
      deps.registry.endToolActivity(sessionId);
      activity.sessionEnded(sessionId);
    }
  });

  router.post('/permission-request', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = resolveSession(body);
    if (!sessionId) {
      // Not a session of the app: the prompt stays in the terminal.
      res.json({ decision: null });
      return;
    }
    activity.permissionOpened(sessionId);

    // Held whether or not someone watches now: a client that starts watching
    // (back from another session, a phone that wakes) gets it replayed.
    const toolName = str(body.tool_name) || 'UnknownTool';
    const { requestId, decision } = deps.registry.openPermission({
      sessionId,
      toolName,
      input: body.tool_input,
      permissionSuggestions: Array.isArray(body.permission_suggestions) ? body.permission_suggestions : undefined,
    });
    const openedAt = Date.now();

    // Ended without an answer from the chat: the chat says so and offers the terminal.
    let isClosedUnanswered = false;
    const closeUnanswered = (reason: 'timeout' | 'cancelled') => {
      if (!deps.registry.isHookRequest(requestId)) return;
      isClosedUnanswered = true;
      deps.registry.cancelPermission(requestId);
      activity.permissionClosed(sessionId);
      deps.onHookEvent?.(sessionId);
      deps.registry.sendToWatchers(sessionId, { kind: 'permission_cancelled', sessionId, requestId, reason });
    };
    const expiry = setTimeout(() => closeUnanswered('timeout'), pendingTimeoutMs);
    expiry.unref?.();

    // The hook was killed (Esc in the TUI) or gave up at its timeout before anyone answered.
    res.on('close', () => {
      if (!res.writableEnded) {
        closeUnanswered(Date.now() - openedAt >= PERMISSION_TIMEOUT_MS - EXPIRY_MARGIN_MS ? 'timeout' : 'cancelled');
      }
    });

    deps.registry.sendToWatchers(sessionId, permissionRequestEvent(requestId, { sessionId, toolName, input: body.tool_input }));
    // Watched only from a subagent view counts as unwatched: the question is
    // for the main session, which nobody has in front of them.
    if (!deps.registry.isAttended(sessionId)) {
      try {
        deps.notifyUnwatched?.(sessionId, toolName);
      } catch (error) {
        console.error('[claude-hooks] notification failed:', error instanceof Error ? error.message : error);
      }
    }

    notifyPhone(sessionId, { kind: 'permission', toolName }, () => deps.registry.isHookRequest(requestId));

    const result = await decision;
    clearTimeout(expiry);
    if (result) {
      activity.permissionClosed(sessionId);
      deps.onHookEvent?.(sessionId);
    } else if (!isClosedUnanswered) {
      activity.permissionDeferred(sessionId);
    }
    if (!res.writableEnded && !res.destroyed) res.json({ decision: result });
  });

  return router;
}
