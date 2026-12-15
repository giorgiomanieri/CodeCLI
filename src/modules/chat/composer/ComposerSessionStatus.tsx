import { useTranslation } from 'react-i18next';

import CacheTimerRing from '@/shared/components/CacheTimerRing';
import { useSessionCache } from '@/shared/sessionCache';

type ComposerSessionStatusProps = {
  sessionId: string;
  /** How many messages the user has sent in the session; undefined while unknown. */
  turn?: number;
};

/** Rendered by ChatComposer: which turn the session is at and how long its prompt cache lasts. */
export default function ComposerSessionStatus({ sessionId, turn }: ComposerSessionStatusProps) {
  const { t } = useTranslation('chat');
  const cache = useSessionCache(sessionId);
  return (
    <div className="flex items-center gap-2.5 px-1.5">
      {turn ? (
        <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground" title={t('composer.turnHint')}>
          {t('composer.turn', { number: turn })}
        </span>
      ) : null}
      {cache && <CacheTimerRing lastRequestAt={cache.lastRequestAt} ttlMs={cache.ttlMs} working={cache.working} />}
    </div>
  );
}
