import { useTranslation } from 'react-i18next';

import type { LLMProvider } from '@/shared/types';
import { LLMProviderLogo } from '@/shared/ui';

/** The agent's logo and name, above each reply and each piece of reasoning. Used by MessageComponent. */
export default function ReplyAuthor({ provider }: { provider: LLMProvider | string }) {
  const { t } = useTranslation('chat');
  return (
    <div className="mb-1.5 flex items-center gap-2" data-reply-author="">
      <div className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full p-0.5 text-foreground">
        <LLMProviderLogo provider={provider} className="h-full w-full" />
      </div>
      <div className="text-xs font-medium text-muted-foreground">
        {provider === 'cursor'
          ? t('messageTypes.cursor')
          : provider === 'codex'
            ? t('messageTypes.codex')
            : provider === 'opencode'
              ? t('messageTypes.opencode', { defaultValue: 'OpenCode' })
              : t('messageTypes.claude')}
      </div>
    </div>
  );
}
