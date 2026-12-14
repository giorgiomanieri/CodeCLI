import { useEffect, useState } from 'react';
import { Copy, CornerUpLeft, ExternalLink } from 'lucide-react';
import type { TFunction } from 'i18next';

import AgentActivityIcon from '@/shared/components/AgentActivityIcon';
import ContextMenu from '@/shared/components/ContextMenu';
import ModelBadge from '@/shared/components/ModelBadge';
import { useOpenParentSession, useOpenSubagent } from '@/shared/context/SubagentNavigationContext';
import { copyTextToClipboard } from '@/shared/utils';
import type { SessionActivityState } from '@/shared/types';
import { useSessionSubagents } from '@/shared/hooks/useSessionSubagents';

/** A subagent counts as working when its transcript moved this recently and its session is not idle. */
const ACTIVE_WINDOW_MS = 15_000;
const TICK_MS = 5_000;

type SidebarSubagentListProps = {
  sessionId: string;
  /** The list is shown; closed, it reads nothing (an update only marks it to be read on reopening). */
  open: boolean;
  /** The parent session's activity; absent when idle. */
  parentActivity?: SessionActivityState;
  t: TFunction;
};

/** The third level of the sidebar: the subagents of one session, under its row. */
export default function SidebarSubagentList({ sessionId, open, parentActivity, t }: SidebarSubagentListProps) {
  const { subagents, loading } = useSessionSubagents(sessionId, open);
  const [now, setNow] = useState(() => Date.now());
  const openSubagent = useOpenSubagent();
  const openParentSession = useOpenParentSession();

  // Lets a subagent's icon go away once it has been quiet for a while.
  useEffect(() => {
    if (!open) return undefined;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const parentIsWorking = parentActivity !== undefined && parentActivity.activity !== 'idle';

  return (
    <div className="mt-1 space-y-0.5 pl-3" data-subagent-list="">
      {subagents.length === 0 && (
        <div className="px-2 py-1 text-xs text-muted-foreground">
          {loading
            ? t('sessions.loadingSubagents', { defaultValue: 'Loading subagents...' })
            : t('sessions.noSubagents', { defaultValue: 'No subagents' })}
        </div>
      )}
      {subagents.map((subagent) => {
        const label = subagent.description || subagent.subagentType || subagent.agentId;
        const isActive = parentIsWorking && now - Date.parse(subagent.lastActivityAt) <= ACTIVE_WINDOW_MS;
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
              {isActive && <AgentActivityIcon activity="tool" size="md" />}
            </button>
          </ContextMenu>
        );
      })}
    </div>
  );
}
