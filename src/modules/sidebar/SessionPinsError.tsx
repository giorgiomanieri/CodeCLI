import type { TFunction } from 'i18next';

import { Button } from '@/shared/ui';
import { useSessionPins } from '@/modules/sidebar/hooks/useSessionPins';

/** Rendered by SidebarContent above the list when the pinned sessions could not be loaded or saved. */
export default function SessionPinsError({ t }: { t: TFunction }) {
  const pins = useSessionPins();
  if (!pins?.hasError) return null;
  return (
    <div role="alert" className="mx-1 mb-2 border-b border-border/60 px-2 pb-2 text-xs text-muted-foreground">
      <p>{t('pinned.error')}</p>
      <Button variant="ghost" size="sm" className="mt-1 h-7 text-xs" onClick={() => void pins.refresh()}>
        {t('buttons.retry', { ns: 'common', defaultValue: 'Try again' })}
      </Button>
    </div>
  );
}
