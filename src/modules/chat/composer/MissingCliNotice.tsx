import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import type { LLMProvider } from '@/shared/types';

const CLIS: Partial<Record<LLMProvider, { name: string; guide: string }>> = {
  claude: { name: 'Claude Code', guide: 'https://code.claude.com/docs/en/setup' },
  codex: { name: 'Codex', guide: 'https://developers.openai.com/codex/cli' },
};
const ACTION = 'rounded-md px-2 py-1 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50';

/**
 * Rendered by ChatInterface above the composer: says that the session's agent is not installed on the
 * computer CodeCLI runs on, which the terminal alone would otherwise tell. Nothing while it is there
 * or while that is unknown.
 */
export default function MissingCliNotice({ provider }: { provider: LLMProvider }) {
  const { t } = useTranslation('chat');
  // The provider last found missing, so a switch to another one hides the notice at once.
  const [missing, setMissing] = useState<LLMProvider | null>(null);
  const cli = CLIS[provider];

  const check = useCallback(async () => {
    try {
      const response = await api.providers.authStatus(provider);
      const body = response.ok ? await response.json() as { data?: { installed?: unknown } } : null;
      return body?.data?.installed === false;
    } catch {
      return false;
    }
  }, [provider]);

  useEffect(() => {
    if (!cli) return undefined;
    let cancelled = false;
    void check().then((isMissing) => {
      if (!cancelled) setMissing(isMissing ? provider : null);
    });
    return () => {
      cancelled = true;
    };
  }, [check, cli, provider]);

  if (!cli || missing !== provider) return null;
  return (
    <div className="chat-content-width mx-auto px-2 sm:px-4">
      <div
        role="alert"
        className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
      >
        <span>{t('missingCli.message', { name: cli.name })}</span>
        <span className="flex shrink-0 gap-2">
          <a href={cli.guide} target="_blank" rel="noreferrer" className={ACTION}>{t('missingCli.guide')}</a>
          <button type="button" className={ACTION} onClick={() => void check().then((isMissing) => setMissing(isMissing ? provider : null))}>
            {t('missingCli.retry')}
          </button>
        </span>
      </div>
    </div>
  );
}
