import type { HTMLAttributes } from 'react';

import { formatAnsweringModelLabel } from '@/shared/modelLabel';
import { cn } from '@/shared/utils';

type ModelBadgeProps = { model: string | null | undefined } & Omit<HTMLAttributes<HTMLSpanElement>, 'title' | 'children'>;

/**
 * Used by the sidebar's subagent and sub-session rows and by the subagent and
 * workspace headers to name the model that runs there ("Opus 5.5"), with the
 * full id in the tooltip. Renders nothing while the model is not known.
 */
export default function ModelBadge({ model, className, ...rest }: ModelBadgeProps) {
  const label = formatAnsweringModelLabel(model);
  if (!label) {
    return null;
  }

  return (
    <span
      {...rest}
      title={model?.trim()}
      className={cn('shrink-0 whitespace-nowrap text-[10px] font-semibold tracking-wide text-muted-foreground', className)}
    >
      {label}
    </span>
  );
}
