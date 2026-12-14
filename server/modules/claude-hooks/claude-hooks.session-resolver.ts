const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SessionRowLike = { session_id: string; provider?: string | null; provider_session_id?: string | null };

/** What the resolver reads and writes; `sessionsDb` in the server, a fake in tests. */
export type AppSessionLookup = {
  getSessionByProviderSessionId(providerSessionId: string): SessionRowLike | null | undefined;
  getSessionById(sessionId: string): SessionRowLike | null | undefined;
  replaceProviderSession(sessionId: string, providerSessionId: string): void;
};

/** How long after `/clear` the session's next new Claude id is taken as the cleared conversation's. */
export const CLEAR_REMAP_WINDOW_MS = 30_000;

/** Why the app expects the terminal's Claude to change id: a resume that may fall back to this id, or a `/clear` until this time. */
type Expectation = { kind: 'fallback'; claudeSessionId: string } | { kind: 'clear'; until: number };

export type AppSessionResolver = {
  (claudeSessionId: string, appSessionId?: string): string | null;
  /** The terminal of `appSessionId` runs `claude --resume`, falling back to a new session under `fallbackClaudeSessionId`. */
  expectFallback(appSessionId: string, fallbackClaudeSessionId: string): void;
  /** A SessionEnd hook: with reason `clear` from a known id, that session's next new id is expected for a short while. */
  noteSessionEnd(claudeSessionId: string, reason: string): void;
};

/**
 * Maps the session id Claude Code puts in hook input to the app's session.
 *
 * A known id wins. An unknown one carrying `appSessionId` (the id the app gave
 * the terminal, CLOUDCLI_APP_SESSION_ID) is mapped only when the app expects
 * that session's Claude to change id: the fallback of a failed `--resume`
 * (exactly the id it was launched with, until a hook from the known id shows
 * the resume worked), or the first new id within 30 s of a `/clear`. That id
 * is then recorded as the session's provider session, so the chat follows the
 * conversation the terminal now has. Any other unknown id is a claude started
 * from inside the session (its Bash tool inherits the environment): it is not
 * this session, so it resolves to nothing and its hooks show no cards.
 */
export function createAppSessionResolver(
  db: AppSessionLookup,
  options: { now?: () => number; clearWindowMs?: number } = {},
): AppSessionResolver {
  const now = options.now ?? Date.now;
  const clearWindowMs = options.clearWindowMs ?? CLEAR_REMAP_WINDOW_MS;
  const expected = new Map<string, Expectation>();

  const accepts = (appSessionId: string, claudeSessionId: string): boolean => {
    const expectation = expected.get(appSessionId);
    if (!expectation) return false;
    if (expectation.kind === 'fallback') return expectation.claudeSessionId === claudeSessionId;
    if (expectation.until >= now()) return true;
    expected.delete(appSessionId);
    return false;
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
    if (!appSessionId || !UUID_PATTERN.test(claudeSessionId)) return null;
    const appSession = db.getSessionById(appSessionId);
    if (!appSession || (appSession.provider && appSession.provider !== 'claude')) return null;
    // A session with no Claude id yet has nothing to take over: its first id is its own.
    if (appSession.provider_session_id && !accepts(appSession.session_id, claudeSessionId)) return null;
    expected.delete(appSession.session_id);
    try {
      db.replaceProviderSession(appSession.session_id, claudeSessionId);
    } catch (error) {
      console.error('[claude-hooks] could not record the new Claude session id:', error instanceof Error ? error.message : error);
    }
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
    expected.set(known.session_id, { kind: 'clear', until: now() + clearWindowMs });
  };

  return resolve;
}
