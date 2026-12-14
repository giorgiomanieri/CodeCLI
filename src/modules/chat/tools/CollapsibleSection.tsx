import React from 'react';

import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/shared/ui';
import { cn } from '@/shared/utils';
import { useIsExportingTranscript } from '@/modules/chat/context/TranscriptRenderContext';
import { ToolDuration, ToolRowIcon } from '@/modules/chat/tools/ToolRowParts';

type CollapsibleSectionProps = {
  title: string;
  /** Extra classes for the title, clickable or not. */
  titleClassName?: string;
  toolName?: string;
  /** Picks the icon in front of the tool name. */
  toolCategory?: string;
  /** How long the call took, shown at the end of the row once it is known. */
  durationMs?: number;
  open?: boolean;
  action?: React.ReactNode;
  badge?: React.ReactNode;
  onTitleClick?: () => void;
  children: React.ReactNode;
  className?: string;
};

// The row stays pinned over its own long content while open.
const ROW_CLASSES = 'flex w-full select-none items-center gap-2 rounded-md px-1.5 py-1 text-[13px] leading-5 transition-colors hover:bg-muted/60 group-data-[state=open]/section:sticky group-data-[state=open]/section:top-0 group-data-[state=open]/section:z-10 group-data-[state=open]/section:bg-background';
const CHEVRON_CLASSES = 'h-3 w-3 flex-shrink-0 text-muted-foreground/60 transition-transform duration-150 group-data-[state=open]/section:rotate-90';

/**
 * Reusable collapsible section with consistent styling.
 *
 * Used by chat's CollapsibleDisplay so every expandable tool block is the same
 * compact row: icon, tool name, short argument, duration, and a chevron that
 * opens the detail underneath.
 */
export const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  title,
  titleClassName,
  toolName,
  toolCategory,
  durationMs,
  open = false,
  action,
  badge,
  onTitleClick,
  children,
  className = '',
}) => {
  // A document has no chevron to click, so a section that stays collapsed in
  // an export is simply content the reader can never reach.
  const isExporting = useIsExportingTranscript();

  const leading = toolName && (
    <>
      <ToolRowIcon category={toolCategory} />
      <span className="flex-shrink-0 font-medium text-foreground/80">{toolName}</span>
    </>
  );
  const trailing = (
    <>
      {badge && <span className="ml-auto flex-shrink-0">{badge}</span>}
      <ToolDuration durationMs={durationMs} />
      {action && <span className="flex-shrink-0">{action}</span>}
    </>
  );

  return (
    <Collapsible defaultOpen={open || isExporting} className={cn('group/section', className)}>
      {/* When there's a clickable title (Edit/Write), only the chevron toggles collapse */}
      {onTitleClick ? (
        <div className={cn(ROW_CLASSES, 'cursor-default text-muted-foreground')}>
          {leading}
          <button
            onClick={onTitleClick}
            className={cn(
              'min-w-0 flex-1 truncate text-left font-mono text-xs text-primary transition-colors hover:text-primary/80 hover:underline',
              titleClassName,
            )}
          >
            {title}
          </button>
          {trailing}
          <CollapsibleTrigger className="flex flex-shrink-0 items-center rounded p-0.5 text-muted-foreground hover:text-foreground">
            <svg
            className={CHEVRON_CLASSES}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          </CollapsibleTrigger>
        </div>
      ) : (
        <CollapsibleTrigger className={cn(ROW_CLASSES, 'text-muted-foreground hover:text-foreground')}>
          {leading}
          <span className={cn('min-w-0 flex-1 truncate text-left', titleClassName)}>{title}</span>
          {trailing}
          <svg
            className={CHEVRON_CLASSES}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
        </CollapsibleTrigger>
      )}

      <CollapsibleContent>
        <div className="mt-1 pb-1 pl-7 pr-1.5">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};
