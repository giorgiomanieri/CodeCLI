import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn, copyTextToClipboard } from '@/shared/utils';
import { ToolStatusBadge } from '@/modules/chat/tools/ToolStatusBadge';
import { ToolDuration, ToolRowIcon } from '@/modules/chat/tools/ToolRowParts';
import type { ToolStatus } from '@/shared/types';

type ActionType = 'copy' | 'open-file' | 'jump-to-results' | 'none';

type OneLineDisplayProps = {
  toolName: string;
  icon?: string;
  label?: string;
  value: string;
  secondary?: string;
  action?: ActionType;
  onAction?: () => void;
  style?: string;
  wrapText?: boolean;
  resultId?: string;
  toolResult?: any;
  toolId?: string;
  status?: ToolStatus;
  /** Picks the icon in front of the tool name. */
  toolCategory?: string;
  /** How long the call took, shown at the end of the row once it is known. */
  durationMs?: number;
};

const ROW_CLASSES = 'group my-0.5 flex items-center gap-2 rounded-md px-1.5 py-1 text-[13px] leading-5 transition-colors hover:bg-muted/60';

/**
 * Unified one-line display for simple tool inputs and results
 * Used by: Bash, Read, Grep/Glob (minimized), TodoRead, etc.
 *
 * Rendered by chat's ToolRenderer for tools configured as single-line.
 */
export const OneLineDisplay: React.FC<OneLineDisplayProps> = ({
  toolName,
  icon,
  label,
  value,
  secondary,
  action = 'none',
  onAction,
  style,
  wrapText = false,
  toolResult,
  toolId,
  status,
  toolCategory,
  durationMs,
}) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const isTerminal = style === 'terminal';
  const name = label || toolName;

  const handleAction = async () => {
    if (action === 'copy' && value) {
      const didCopy = await copyTextToClipboard(value);
      if (!didCopy) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else if (onAction) {
      onAction();
    }
  };

  const renderCopyButton = () => (
    <button
      onClick={handleAction}
      className="flex-shrink-0 text-muted-foreground/50 opacity-0 transition-all hover:text-muted-foreground group-hover:opacity-100"
      title={t('chat:misc.copyToClipboard')}
      aria-label={t('chat:misc.copyToClipboard')}
    >
      {copied ? (
        <svg className="h-3 w-3 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
        </svg>
      ) : (
        <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
        </svg>
      )}
    </button>
  );

  const leading = (
    <>
      <ToolRowIcon category={toolCategory} />
      {name && <span className="flex-shrink-0 font-medium text-foreground/80">{name}</span>}
    </>
  );

  // Terminal style: the command in a muted pill
  if (isTerminal) {
    return (
      <div className="group my-1">
        <div className="flex items-start gap-2 px-1.5">
          <ToolRowIcon category={toolCategory ?? 'bash'} className="mt-1.5" />
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <div className="min-w-0 flex-1 rounded-md bg-muted/70 px-2.5 py-1">
              <code className={`font-mono text-xs text-foreground ${wrapText ? 'whitespace-pre-wrap break-all' : 'block truncate'}`}>
                <span className="select-none text-muted-foreground">$ </span>{value}
              </code>
            </div>
            {status && <ToolStatusBadge status={status} className="mt-1" />}
            <ToolDuration durationMs={durationMs} className="mt-1" />
            {action === 'copy' && <span className="mt-1.5">{renderCopyButton()}</span>}
          </div>
        </div>
        {secondary && (
          <div className="ml-7 mt-1">
            <span className="text-[11px] italic text-muted-foreground/70">
              {secondary}
            </span>
          </div>
        )}
      </div>
    );
  }

  // File open style
  if (action === 'open-file') {
    const displayName = value.split('/').pop() || value;
    return (
      <div className={ROW_CLASSES}>
        {leading}
        <button
          onClick={handleAction}
          className="min-w-0 truncate font-mono text-xs text-primary transition-colors hover:text-primary/80 hover:underline"
          title={value}
        >
          {displayName}
        </button>
        {status && <ToolStatusBadge status={status} className="ml-auto" />}
        <ToolDuration durationMs={durationMs} className={status ? undefined : 'ml-auto'} />
      </div>
    );
  }

  // Search / jump-to-results style
  if (action === 'jump-to-results') {
    return (
      <div className={ROW_CLASSES}>
        {leading}
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground/80">
          {value}
        </span>
        {secondary && (
          <span className="flex-shrink-0 text-[11px] italic text-muted-foreground/70">
            {secondary}
          </span>
        )}
        {status && <ToolStatusBadge status={status} />}
        <ToolDuration durationMs={durationMs} />
        {toolResult && (
          <a
            href={`#tool-result-${toolId}`}
            className="flex flex-shrink-0 items-center gap-0.5 text-[11px] text-primary transition-colors hover:text-primary/80"
          >
            <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </a>
        )}
      </div>
    );
  }

  // Default one-line style
  return (
    <div className={ROW_CLASSES}>
      {icon && icon !== 'terminal' ? (
        <>
          <span className="flex-shrink-0 text-xs text-muted-foreground">{icon}</span>
          {name && <span className="flex-shrink-0 font-medium text-foreground/80">{name}</span>}
        </>
      ) : leading}
      <span className={cn('min-w-0 flex-1 font-mono text-xs text-foreground/80', wrapText ? 'whitespace-pre-wrap break-all' : 'truncate')}>
        {value}
      </span>
      {secondary && (
        <span className="flex-shrink-0 text-[11px] italic text-muted-foreground/70">
          {secondary}
        </span>
      )}
      {status && <ToolStatusBadge status={status} />}
      <ToolDuration durationMs={durationMs} />
      {action === 'copy' && renderCopyButton()}
    </div>
  );
};
