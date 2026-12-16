import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';

import { sessionsDb } from '@/modules/database/index.js';
import { CodexProviderAuth } from '@/modules/providers/list/codex/codex-auth.provider.js';
import { sessionsService } from '@/modules/providers/services/sessions.service.js';
import type { ProviderAccountsAdapter, SavedProviderAccount } from '@/shared/types.js';
import { readJsonConfig, readObjectRecord, readOptionalString, writePrivateJson } from '@/shared/utils.js';

type JsonRecord = Record<string, unknown>;

/** OpenAI's own claims, in a token beside the standard ones. */
const OPENAI_CLAIMS_KEY = 'https://api.openai.com/auth';

/** What a token says. Only read to name the account, so its signature is not checked. */
function readClaims(token: unknown): JsonRecord {
  try {
    const payload = readOptionalString(token)?.split('.')[1] ?? '';
    return readObjectRecord(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))) ?? {};
  } catch {
    return {};
  }
}

/** Two people can share a workspace, and one can have several: both make the account. */
function readAccountId(auth: JsonRecord): string | null {
  const tokens = readObjectRecord(auth.tokens);
  if (tokens) {
    const claims = readClaims(tokens.id_token);
    const openAi = readObjectRecord(claims[OPENAI_CLAIMS_KEY]) ?? {};
    const user = readOptionalString(openAi.chatgpt_user_id) ?? readOptionalString(claims.sub) ?? readOptionalString(claims.email);
    const workspace = readOptionalString(tokens.account_id) ?? readOptionalString(openAi.chatgpt_account_id);
    return user ? [user, workspace].filter(Boolean).join('_') : null;
  }
  const apiKey = readOptionalString(auth.OPENAI_API_KEY);
  return apiKey ? `api-key_${createHash('sha256').update(apiKey).digest('hex').slice(0, 12)}` : null;
}

const describe = ({ id, login }: SavedProviderAccount): ReturnType<ProviderAccountsAdapter['describe']> => {
  const tokens = readObjectRecord(login.tokens);
  if (!tokens) {
    return { email: 'API key', organization: null, plan: null };
  }
  const claims = readClaims(tokens.id_token);
  const plan = readOptionalString(readObjectRecord(claims[OPENAI_CLAIMS_KEY])?.chatgpt_plan_type);
  return {
    email: readOptionalString(claims.email) ?? id,
    // The token names the person's API organizations, not the ChatGPT workspace.
    organization: null,
    plan: plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : null,
  };
};

/**
 * Codex's login for the provider accounts service: the whole of `auth.json`.
 * A Codex left open keeps the account it started with. It neither writes over
 * another account's file nor renews its own login after the change, so only
 * the sessions at work here hold a change back. A factory for the tests.
 */
export function createCodexAccountsAdapter(
  options: Partial<Pick<ProviderAccountsAdapter, 'listBusySessions'>> = {},
): ProviderAccountsAdapter {
  const auth = new CodexProviderAuth();
  const authPath = () => path.join(auth.resolveCodexHome(), 'auth.json');
  return {
    label: 'Codex',
    storePath: () => path.join(auth.resolveCodexHome(), 'codecli-accounts.json'),
    isSupported: () => auth.usesLoginFile(),
    listBusySessions: options.listBusySessions ?? (async () =>
      (await sessionsService.listRunningSessions())
        .filter((session) => session.provider === 'codex')
        .map((session) => sessionsDb.getSessionById(session.sessionId)?.custom_name || session.sessionId)),

    async readCurrent() {
      const login = await readJsonConfig(authPath());
      const isSignedOut = !Object.entries(login).some(([key, value]) => key !== 'auth_mode' && key !== 'last_refresh' && value);
      const id = isSignedOut ? null : readAccountId(login);
      return { current: id ? { id, login, profile: {} } : null, isSignedOut };
    },
    writeCurrent: ({ login }) => writePrivateJson(authPath(), login),
    // `codex logout` revokes the login it removes, and a sign-in over another one may too.
    clearCurrent: () => rm(authPath(), { force: true }),
    // Its locks are held through the system, out of reach from here. The write is a single step.
    withLock: (run) => run(),
    describe,
    expiresAt: () => null,
  };
}
