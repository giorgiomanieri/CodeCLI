import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BrainIcon } from 'lucide-react';

/**
 * An assistant turn's reasoning, always in full: whoever does not want to read
 * it turns it off in the quick settings. The text looks like any other reply,
 * only named as reasoning. Used by MessageComponent.
 */
export function Reasoning({ className, children }: { className?: string; children: ReactNode }) {
  const { t } = useTranslation('chat');
  return (
    <div className={className}>
      <div className="not-prose mb-1 flex items-center gap-2 text-xs text-muted-foreground">
        <BrainIcon className="h-3.5 w-3.5" aria-hidden />
        {t('thinking.label', 'Reasoning')}
      </div>
      {children}
    </div>
  );
}
