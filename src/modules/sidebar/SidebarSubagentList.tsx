import { Bot, ChevronRight, Copy, CornerUpLeft, ExternalLink } from 'lucide-react';
import type { TFunction } from 'i18next';

import AgentActivityIcon from '@/shared/components/AgentActivityIcon';
import ContextMenu from '@/shared/components/ContextMenu';
import ModelBadge from '@/shared/components/ModelBadge';
import { useOpenParentSession, useOpenSubagent } from '@/shared/context/SubagentNavigationContext';
import { cn, copyTextToClipboard } from '@/shared/utils';
import type { SessionActivityState } from '@/shared/types';
import { useRunningSubagents } from '@/shared/hooks/useRunningSubagents';

type SidebarSubagentListProps = {
  sessionId: string;
  /** The rows are shown under the count. */
  open: boolean;
  onToggle: (sessionId: string) => void;
  /** The parent session's activity; absent when idle. */
  parentActivity?: SessionActivityState;
  t: TFunction;
};

/**
 * Rendered by SidebarProjectSessions under a Claude session: how many of its subagents are at work,
 * and one row for each. One that has finished leaves the list, and with none at work nothing shows.
 */
export default function SidebarSubagentList({ sessionId, open, onToggle, parentActivity, t }: SidebarSubagentListProps) {
  const isParentWorking = parentActivity !== undefined && parentActivity.activity !== 'idle';
  const subagents = useRunningSubagents(sessionId, isParentWorking);
  const openSubagent = useOpenSubagent();
  const openParentSession = useOpenParentSession();

  if (subagents.length === 0) return null;

  return (
    <>
    <button
      type="button"
      data-subagent-toggle=""
      aria-expanded={open}
      className="flex min-h-7 w-full items-center gap-1.5 rounded-md px-1 text-left text-[13px] text-purple-600 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-purple-300 touch:min-h-11"
      onClick={() => onToggle(sessionId)}
    >
      <ChevronRight className={cn('h-3.5 w-3.5 flex-shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden="true" />
      <Bot className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <span className="truncate">{t('sessions.subagents', { count: subagents.length })}</span>
    </button>
    {open && (
    <div className="mt-1 space-y-0.5 pl-3" data-subagent-list="">
      {subagents.map((subagent) => {
        const label = subagent.description || subagent.subagentType || subagent.agentId;
        return (
          <ContextMenu
            key={subagent.agentId}
            menuLabel={t('contextMenu.subagentLabel', { defaultValue: 'Subagent actions' })}
            items={[
              {
                key: 'open',
                label: t('contextMenu.open', { defaultValue: 'Open' }),
                icon: ExternalLink,
                onSelect: () => openSubagent(sessionId, subagent.agentId),
              },
              {
                key: 'copyAgentId',
                label: t('contextMenu.copyAgentId', { defaultValue: 'Copy agent id' }),
                icon: Copy,
                onSelect: () => { void copyTextToClipboard(subagent.agentId); },
              },
              {
                key: 'parent',
                label: t('contextMenu.goToParent', { defaultValue: 'Go to parent session' }),
                icon: CornerUpLeft,
                showDividerBefore: true,
                onSelect: () => openParentSession(sessionId),
              },
            ]}
          >
            <button
              type="button"
              data-subagent-row={subagent.agentId}
              onClick={() => openSubagent(sessionId, subagent.agentId)}
              className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-foreground/80 hover:bg-accent touch:min-h-11"
            >
              <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
              <ModelBadge model={subagent.model} data-subagent-model="" />
              <AgentActivityIcon activity="tool" size="md" />
            </button>
          </ContextMenu>
        );
      })}
    </div>
    )}
    </>
  );
}
