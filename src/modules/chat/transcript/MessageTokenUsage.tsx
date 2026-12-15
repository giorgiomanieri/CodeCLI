import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { messageTokenCounts, type TokenCounts } from '@/modules/chat/utils/tokenUsage';
import { formatTokenCount } from '@/shared/utils';
import type { ChatMessage } from '@/shared/types';

/** "↑ 1,2K · ↓ 340", plus "· cache 5,1K" when the response read or wrote cache. */
function useTokenLabels(counts: TokenCounts) {
  const { t, i18n } = useTranslation('chat');
  const cache = counts.cacheRead + counts.cacheWrite;
  const base = `↑ ${formatTokenCount(counts.input, i18n?.language)} · ↓ ${formatTokenCount(counts.output, i18n?.language)}`;
  const text = cache > 0
    ? `${base} · ${t('message.tokenUsage.cache', { value: formatTokenCount(cache, i18n?.language), defaultValue: 'cache {{value}}' })}`
    : base;
  const title = t('message.tokenUsage.exact', {
    input: counts.input,
    output: counts.output,
    cacheRead: counts.cacheRead,
    cacheWrite: counts.cacheWrite,
    defaultValue: 'Input: {{input}} · Output: {{output}} · Cache read: {{cacheRead}} · Cache written: {{cacheWrite}}',
  });

  return { text, title };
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

export default MessageTokenUsage;
