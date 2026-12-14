const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type SessionRowLike = { session_id: string; provider?: string | null; provider_session_id?: string | null };

/** What the resolver reads and writes; `sessionsDb` in the server, a fake in tests. */
export type AppSessionLookup = {
  getSessionByProviderSessionId(providerSessionId: string): SessionRowLike | null | undefined;
  getSessionById(sessionId: string): SessionRowLike | null | undefined;
  replaceProviderSession(sessionId: string, providerSessionId: string): void;
};

/**
 * Maps the session id Claude Code puts in hook input to the app's session.
 *
 * A known id wins. An unknown one is mapped by `appSessionId`, the id the app
 * gave the terminal it runs in (CLOUDCLI_APP_SESSION_ID): Claude runs under an
 * id the app did not choose after `/clear`, or when `--resume` failed and the
 * fallback started a new session. That id is then recorded as the session's
 * provider session, so the chat follows the conversation the terminal now has.
 */
export function createAppSessionResolver(db: AppSessionLookup) {
  return (claudeSessionId: string, appSessionId?: string): string | null => {
    if (claudeSessionId) {
      const known = db.getSessionByProviderSessionId(claudeSessionId) ?? db.getSessionById(claudeSessionId);
      if (known) return known.session_id;
    }
    if (!appSessionId) return null;
    const appSession = db.getSessionById(appSessionId);
    if (!appSession || (appSession.provider && appSession.provider !== 'claude')) return null;
    if (UUID_PATTERN.test(claudeSessionId) && appSession.provider_session_id !== claudeSessionId) {
      try {
        db.replaceProviderSession(appSession.session_id, claudeSessionId);
      } catch (error) {
        console.error('[claude-hooks] could not record the new Claude session id:', error instanceof Error ? error.message : error);
      }
    }
    return appSession.session_id;
  };
}
