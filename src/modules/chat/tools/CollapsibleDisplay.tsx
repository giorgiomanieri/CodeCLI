import React from 'react';
import { useTranslation } from 'react-i18next';

import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/shared/ui';
import { CollapsibleSection } from '@/modules/chat/tools/CollapsibleSection';

type CollapsibleDisplayProps = {
  toolName: string;
  toolId?: string;
  title: string;
  /** Extra classes for the title, e.g. `font-mono` for a file name that cannot be clicked. */
  titleClassName?: string;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  badge?: React.ReactNode;
  onTitleClick?: () => void;
  children: React.ReactNode;
  showRawParameters?: boolean;
  rawContent?: string;
  className?: string;
  toolCategory?: string;
  /** How long the call took; see CollapsibleSection. */
  durationMs?: number;
};

/**
 * Rendered by chat's ToolRenderer for tools configured to show their input and
 * result inside an expandable row marked with the icon of its category, and by BashEditDiff
 * for each file a Bash command changed, so those read like the Edit rows.
 */
export const CollapsibleDisplay: React.FC<CollapsibleDisplayProps> = ({
  toolName,
  title,
  titleClassName,
  defaultOpen = false,
  action,
  badge,
  onTitleClick,
  children,
  showRawParameters = false,
  rawContent,
  className = '',
  toolCategory,
  durationMs,
}) => {
  const { t } = useTranslation('chat');
  return (
    <div className={`my-0.5 ${className}`}>
      <CollapsibleSection
        title={title}
        titleClassName={titleClassName}
        toolName={toolName}
        toolCategory={toolCategory}
        durationMs={durationMs}
        open={defaultOpen}
        action={action}
        badge={badge}
        onTitleClick={onTitleClick}
      >
        {children}

        {showRawParameters && rawContent && (
          <Collapsible className="mt-2">
            <CollapsibleTrigger className="flex items-center gap-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground">
              <svg
                className="h-2.5 w-2.5 flex-shrink-0 transition-transform duration-150 data-[state=open]:rotate-90"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
              {t('toolRows.rawParams')}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <pre className="mt-1 overflow-hidden whitespace-pre-wrap break-words rounded-md bg-muted/60 p-2 font-mono text-[11px] text-muted-foreground">
                {rawContent}
              </pre>
            </CollapsibleContent>
          </Collapsible>
        )}
      </CollapsibleSection>
    </div>
  );
};
