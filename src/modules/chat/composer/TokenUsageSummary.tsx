import { memo } from 'react';
import { ActivityIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useSessionTokenTotal } from '@/modules/chat/utils/tokenUsage';
import { formatTokenCount } from '@/shared/utils';

type TokenUsageSummaryProps = {
  usage: Record<string, unknown> | null;
  /** The open session, whose total is in the tooltip. */
  sessionId?: string;
  onClick?: () => void;
};

const readUsageNumber = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Rendered by chat's ChatComposer to show the session's context-window usage
 * and open the detailed token breakdown on click.
 */
function TokenUsageSummary({ usage, sessionId, onClick }: TokenUsageSummaryProps) {
  const { t, i18n } = useTranslation();
  const session = useSessionTokenTotal(sessionId ?? null);
  const exact = (value: number) => value.toLocaleString(i18n.language);
  const breakdown =
    usage?.breakdown && typeof usage.breakdown === 'object'
      ? usage.breakdown as Record<string, unknown>
      : null;
  const inputTokens = readUsageNumber(usage?.inputTokens ?? breakdown?.input);
  const outputTokens = readUsageNumber(usage?.outputTokens ?? breakdown?.output);
  const usedTokens = readUsageNumber(usage?.used) || inputTokens + outputTokens;

  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-background/70 px-2 text-xs text-muted-foreground shadow-sm transition-colors hover:border-primary/25 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:gap-2 sm:px-2.5"
      title={[
        t('chat:composer.contextTokens', { count: exact(usedTokens) as unknown as number }),
        session && t('chat:composer.sessionTokens', {
          input: exact(session.input), output: exact(session.output), cacheRead: exact(session.cacheRead), cacheWrite: exact(session.cacheWrite),
        }),
      ].filter(Boolean).join('\n')}
      aria-label={t('chat:misc.showTokenUsage')}
    >
      <span className="hidden h-5 w-5 place-items-center rounded-md bg-primary/10 text-primary sm:grid">
        <ActivityIcon className="h-3.5 w-3.5" />
      </span>
      <span className="font-medium text-foreground">{formatTokenCount(usedTokens, i18n.language)}</span>
      <span className="hidden text-muted-foreground/70 sm:inline">
        {t('chat:composer.contextLabel')}
      </span>
    </button>
  );
}

/** Memoized: the composer re-renders on every keystroke and this row's numbers only move when a turn ends. */
export default memo(TokenUsageSummary);
