import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Bot } from 'lucide-react';

import { ComposerMenuHeading, ComposerMenuItem, ComposerMenuSurface } from '@/modules/chat/composer/ComposerMenuPrimitives';
import { useComposerMenuAnchor } from '@/modules/chat/hooks/useComposerMenuAnchor';
import { formatTaskDuration } from '@/modules/chat/utils/backgroundTasks';
import ModelBadge from '@/shared/components/ModelBadge';
import { useOpenSubagent } from '@/shared/context/SubagentNavigationContext';
import type { SubagentSummary } from '@/shared/types';

type RunningSubagentsButtonProps = {
  sessionId: string;
  /** The subagents at work now; the button is not drawn without any. */
  subagents: SubagentSummary[];
  /** The look of the tabs above the composer, shared with the Stop button. */
  className: string;
};

/**
 * How many subagents of the viewed session are at work. It opens their list,
 * where each one leads to its read-only transcript.
 *
 * Rendered by chat's ActivityIndicator, before the Stop button.
 */
export default function RunningSubagentsButton({ sessionId, subagents, className }: RunningSubagentsButtonProps) {
  const { t } = useTranslation('chat');
  const openSubagent = useOpenSubagent();
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const { triggerRef, menuRef, anchor } = useComposerMenuAnchor(isOpen, close, 380);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isOpen) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isOpen]);

  if (subagents.length === 0) return null;
  const label = t('runningSubagents.count', { count: subagents.length });

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={label}
        title={label}
        onClick={() => setIsOpen((open) => !open)}
        className={`${className} pointer-events-auto gap-1.5 text-purple-600 hover:bg-card hover:text-purple-700 dark:text-purple-300 dark:hover:text-purple-200`}
      >
        <Bot className="h-4 w-4" aria-hidden />
        <span className="font-medium tabular-nums">{subagents.length}</span>
      </button>
      {isOpen && anchor && createPortal(
        <ComposerMenuSurface anchor={anchor} menuRef={menuRef} ariaLabel={label}>
          <ComposerMenuHeading>{label}</ComposerMenuHeading>
          {subagents.map((subagent) => {
            const startedAt = Date.parse(subagent.startedAt ?? '');
            return (
              <ComposerMenuItem
                key={subagent.agentId}
                role="menuitem"
                isSelected={false}
                label={subagent.description || subagent.subagentType || subagent.agentId}
                description={(
                  <span className="flex items-center gap-2">
                    <ModelBadge model={subagent.model} />
                    {!Number.isNaN(startedAt) && (
                      <span className="tabular-nums">{formatTaskDuration(Math.max(0, now - startedAt))}</span>
                    )}
                  </span>
                )}
                onSelect={() => {
                  close();
                  openSubagent(sessionId, subagent.agentId);
                }}
              />
            );
          })}
        </ComposerMenuSurface>,
        document.body,
      )}
    </>
  );
}
