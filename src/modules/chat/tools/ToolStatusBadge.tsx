import { useTranslation } from 'react-i18next';

import { cn } from '@/shared/utils';
import type { ToolStatus } from '@/shared/types';


const STATUS_CLASSES: Record<ToolStatus, string> = {
  running: 'bg-primary/10 text-primary',
  completed: 'bg-muted text-muted-foreground',
  error: 'bg-destructive/10 text-destructive',
  denied: 'bg-muted text-foreground/70 ring-1 ring-inset ring-border',
};

type ToolStatusBadgeProps = {
  status: ToolStatus;
  className?: string;
};

/**
 * Used by chat's ToolRenderer, BashCommandDisplay and OneLineDisplay to label a
 * tool call's pending, running, error or denied state.
 */
export function ToolStatusBadge({ status, className }: ToolStatusBadgeProps) {
  const { t } = useTranslation('chat');
  return (
    <span
      className={cn(
        'inline-flex items-center rounded px-1.5 py-px text-[10px] font-medium',
        STATUS_CLASSES[status],
        className,
      )}
    >
      {t(`toolRows.status.${status}`)}
    </span>
  );
}
