import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { formatTokenCount, messageTokenCounts, type TokenCounts } from '@/modules/chat/utils/tokenUsage';
import type { ChatMessage } from '@/shared/types';

/** "↑ 1,2k · ↓ 340", plus "· cache 5,1k" when the response read or wrote cache. */
function useTokenLabels(counts: TokenCounts) {
  const { t } = useTranslation('chat');
  const cache = counts.cacheRead + counts.cacheWrite;
  const base = `↑ ${formatTokenCount(counts.input)} · ↓ ${formatTokenCount(counts.output)}`;
  const text = cache > 0
    ? `${base} · ${t('message.tokenUsage.cache', { value: formatTokenCount(cache), defaultValue: 'cache {{value}}' })}`
    : base;
  const title = t('message.tokenUsage.exact', {
    input: counts.input,
    output: counts.output,
    cacheRead: counts.cacheRead,
    cacheWrite: counts.cacheWrite,
    defaultValue: 'Input: {{input}} · Output: {{output}} · Cache read: {{cacheRead}} · Cache written: {{cacheWrite}}',
  });

  return { base, text, title, t };
}

const TokenUsageRow = ({ counts }: { counts: TokenCounts }) => {
  const { text, title } = useTokenLabels(counts);

  return (
    <span data-token-usage title={title} className="whitespace-nowrap text-[10px] tabular-nums text-muted-foreground/70">
      {text}
    </span>
  );
};

/**
 * Used by chat's MessageComponent to show what a response cost, in the footer
 * beside the model label. Renders nothing for a message that carries no usage
 * (a user turn, a locally fabricated notice, a provider that reports none).
 */
const MessageTokenUsage = memo(({ message }: { message: Pick<ChatMessage, 'responseUsage' | 'responseUsageId'> }) => {
  const counts = messageTokenCounts(message);
  return counts ? <TokenUsageRow counts={counts} /> : null;
});
MessageTokenUsage.displayName = 'MessageTokenUsage';

/** Used by WorkspaceHeader: "Sessione: ↑ … · ↓ …" for the whole open session, with the exact figures in the tooltip. */
export const SessionTokenTotal = memo(({ counts }: { counts: TokenCounts }) => {
  // The cache figure stays in the tooltip: the header has little room.
  const { base, title, t } = useTokenLabels(counts);

  return (
    <span data-session-token-total title={title} className="shrink-0 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">
      {t('message.tokenUsage.session', { defaultValue: 'Session' })}: {base}
    </span>
  );
});
SessionTokenTotal.displayName = 'SessionTokenTotal';

export default MessageTokenUsage;
