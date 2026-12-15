const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SessionRowLike = { session_id: string; provider?: string | null; provider_session_id?: string | null };

/** What the resolver reads and writes; `sessionsDb` in the server, a fake in tests. */
export type AppSessionLookup = {
  getSessionByProviderSessionId(providerSessionId: string): SessionRowLike | null | undefined;
  getSessionById(sessionId: string): SessionRowLike | null | undefined;
  /** `context_cleared`: the conversation left behind stays readable as the session's earlier part. */
  replaceProviderSession(sessionId: string, providerSessionId: string, reason?: 'edit' | 'context_cleared'): void;
};

/**
 * Both /clear hooks run in the background, so SessionStart(clear) can reach the server just
 * before the SessionEnd(clear) it follows: it waits this long for it. Only the order of two
 * hooks fired together, never the time until the next message.
 */
export const CLEAR_HOOK_ORDER_SLACK_MS = 5_000;

/** Why the app expects the terminal's Claude to change id: a resume that may fall back to this id, or a `/clear` (until its SessionStart). */
type Expectation = { kind: 'fallback'; claudeSessionId: string } | { kind: 'clear' };

export type AppSessionResolver = {
  (claudeSessionId: string, appSessionId?: string): string | null;
  /** The terminal of `appSessionId` runs `claude --resume`, falling back to a new session under `fallbackClaudeSessionId`. */
  expectFallback(appSessionId: string, fallbackClaudeSessionId: string): void;
  /** A SessionEnd hook: with reason `clear` from a known id, that session's SessionStart(clear) is expected. */
  noteSessionEnd(claudeSessionId: string, reason: string): void;
  /**
   * A SessionStart hook. With source `clear`, from the terminal of `appSessionId` after the
   * SessionEnd(clear) of that session's known id, its new id becomes the session's. Returns the
   * app session it now maps to, or null.
   */
  noteSessionStart(claudeSessionId: string, source: string, appSessionId?: string): string | null;
};

/**
 * Maps the session id Claude Code puts in hook input to the app's session.
 *
 * A known id wins. An unknown one carrying `appSessionId` (the id the app gave
 * the terminal, CODECLI_APP_SESSION_ID) is mapped only when the app expects
 * that session's Claude to change id: the fallback of a failed `--resume`
 * (exactly the id it was launched with, until a hook from the known id shows
 * the resume worked), or, after a `/clear` (SessionEnd reason clear from the
 * known id), the id of the SessionStart with source clear that the same
 * terminal sends, however long until the next message. That id
 * is then recorded as the session's provider session, so the chat follows the
 * conversation the terminal now has. Any other unknown id is a claude started
 * from inside the session (its Bash tool inherits the environment): it is not
 * this session, so it resolves to nothing and its hooks show no cards.
 */
export function createAppSessionResolver(
  db: AppSessionLookup,
  options: {
    now?: () => number;
    /** The terminal's /clear gave the session a new conversation: the open chats read it again. */
    onCleared?: (appSessionId: string) => void;
  } = {},
): AppSessionResolver {
  const now = options.now ?? Date.now;
  const expected = new Map<string, Expectation>();
  // A SessionStart(clear) that arrived before the SessionEnd(clear) of its session.
  const earlyStarts = new Map<string, { claudeSessionId: string; at: number }>();

  // Only a fallback is taken from an ordinary hook; a /clear waits for its SessionStart.
  const accepts = (appSessionId: string, claudeSessionId: string): boolean => {
    const expectation = expected.get(appSessionId);
    return expectation?.kind === 'fallback' && expectation.claudeSessionId === claudeSessionId;
  };

  const record = (appSessionId: string, claudeSessionId: string, isClear = false) => {
    expected.delete(appSessionId);
    earlyStarts.delete(appSessionId);
    try {
      db.replaceProviderSession(appSessionId, claudeSessionId, isClear ? 'context_cleared' : 'edit');
    } catch (error) {
      console.error('[claude-hooks] could not record the new Claude session id:', error instanceof Error ? error.message : error);
      return;
    }
    if (isClear) options.onCleared?.(appSessionId);
  };

  /** The app session `appSessionId` names, when it is a Claude session. */
  const claudeAppSession = (appSessionId: string | undefined) => {
    if (!appSessionId) return null;
    const appSession = db.getSessionById(appSessionId);
    if (!appSession || (appSession.provider && appSession.provider !== 'claude')) return null;
    return appSession;
  };

  const resolve = ((claudeSessionId: string, appSessionId?: string): string | null => {
    if (claudeSessionId) {
      const known = db.getSessionByProviderSessionId(claudeSessionId) ?? db.getSessionById(claudeSessionId);
      if (known) {
        // The terminal's Claude still runs under the id the app knows: a resume worked.
        if (expected.get(known.session_id)?.kind === 'fallback') expected.delete(known.session_id);
        return known.session_id;
      }
    }
    if (!UUID_PATTERN.test(claudeSessionId)) return null;
    const appSession = claudeAppSession(appSessionId);
    if (!appSession) return null;
    // A session with no Claude id yet has nothing to take over: its first id is its own.
    if (appSession.provider_session_id && !accepts(appSession.session_id, claudeSessionId)) return null;
    record(appSession.session_id, claudeSessionId);
    return appSession.session_id;
  }) as AppSessionResolver;

  resolve.expectFallback = (appSessionId, fallbackClaudeSessionId) => {
    if (appSessionId && fallbackClaudeSessionId) {
      expected.set(appSessionId, { kind: 'fallback', claudeSessionId: fallbackClaudeSessionId });
    }
  };

  resolve.noteSessionEnd = (claudeSessionId, reason) => {
    if (reason !== 'clear' || !claudeSessionId) return;
    const known = db.getSessionByProviderSessionId(claudeSessionId) ?? db.getSessionById(claudeSessionId);
    if (!known) return;
    const early = earlyStarts.get(known.session_id);
    earlyStarts.delete(known.session_id);
    if (early && now() - early.at <= CLEAR_HOOK_ORDER_SLACK_MS && early.claudeSessionId !== claudeSessionId) {
      record(known.session_id, early.claudeSessionId, true);
      return;
    }
    expected.set(known.session_id, { kind: 'clear' });
  };

  resolve.noteSessionStart = (claudeSessionId, source, appSessionId) => {
    if (source !== 'clear' || !claudeSessionId || !UUID_PATTERN.test(claudeSessionId)) return null;
    const known = db.getSessionByProviderSessionId(claudeSessionId) ?? db.getSessionById(claudeSessionId);
    if (known) return known.session_id;
    const appSession = claudeAppSession(appSessionId);
    if (!appSession) return null;
    if (expected.get(appSession.session_id)?.kind === 'clear') {
      record(appSession.session_id, claudeSessionId, true);
      return appSession.session_id;
    }
    // Maybe ahead of its SessionEnd(clear); a nested claude's own /clear never gets one.
    earlyStarts.set(appSession.session_id, { claudeSessionId, at: now() });
    return null;
  };

  return resolve;
}
