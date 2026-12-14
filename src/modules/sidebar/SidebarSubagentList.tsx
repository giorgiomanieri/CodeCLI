import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';

import AgentActivityIcon from '@/shared/components/AgentActivityIcon';
import ModelBadge from '@/shared/components/ModelBadge';
import { useOpenSubagent } from '@/shared/context/SubagentNavigationContext';
import type { SessionActivityState } from '@/shared/types';
import { useSessionSubagents } from '@/shared/hooks/useSessionSubagents';

/** A subagent counts as working when its transcript moved this recently and its session is not idle. */
const ACTIVE_WINDOW_MS = 15_000;
const TICK_MS = 5_000;

type SidebarSubagentListProps = {
  sessionId: string;
  /** The list is shown; it stays mounted once opened so closing and reopening does not read again. */
  open: boolean;
  /** The parent session's activity; absent when idle. */
  parentActivity?: SessionActivityState;
  t: TFunction;
};

/** The third level of the sidebar: the subagents of one session, under its row. */
export default function SidebarSubagentList({ sessionId, open, parentActivity, t }: SidebarSubagentListProps) {
  const { subagents, loading } = useSessionSubagents(sessionId, true);
  const [now, setNow] = useState(() => Date.now());
  const openSubagent = useOpenSubagent();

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
        <div className="px-2 py-1 text-[11px] text-muted-foreground">
          {loading
            ? t('sessions.loadingSubagents', { defaultValue: 'Loading subagents...' })
            : t('sessions.noSubagents', { defaultValue: 'No subagents' })}
        </div>
      )}
      {subagents.map((subagent) => {
        const label = subagent.description || subagent.subagentType || subagent.agentId;
        const isActive = parentIsWorking && now - Date.parse(subagent.lastActivityAt) <= ACTIVE_WINDOW_MS;
        return (
          <button
            key={subagent.agentId}
            type="button"
            data-subagent-row={subagent.agentId}
            onClick={() => openSubagent(sessionId, subagent.agentId)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-foreground/80 hover:bg-accent"
          >
            <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
            <ModelBadge model={subagent.model} data-subagent-model="" />
            {isActive && <AgentActivityIcon activity="tool" size="sm" />}
          </button>
        );
      })}
    </div>
  );
}
