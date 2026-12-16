import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { Tooltip } from '@/shared/ui';
import { cn } from '@/shared/utils';
import { SESSION_STATUS_COLORS } from '@/shared/constants';
import { getSessionTabs, subscribeToSessionTabs } from '@/shared/sessionTabs';
import { useAllSessionActivity } from '@/shared/hooks/useSessionActivity';
import type { Project } from '@/shared/types';

type ProjectStatusDotProps = {
  project: Project;
  /** The open session, whose news is already on screen. */
  selectedSessionId?: string;
  activeSessions: ReadonlySet<string>;
  backgroundSessionIds: ReadonlySet<string>;
  attentionSessionIds: ReadonlySet<string>;
};

/**
 * Says, also with the project closed, that some of its sessions wait for an
 * answer, work, still have background work or have news to read. It shows the
 * most pressing of these, in the colours of the session rows. Its own component so that the
 * frequent activity updates redraw the dot and not the project. Rendered by
 * SidebarProjectItem.
 */
export default function ProjectStatusDot({ project, selectedSessionId, activeSessions, backgroundSessionIds, attentionSessionIds }: ProjectStatusDotProps) {
  const { t } = useTranslation('sidebar');
  const activity = useAllSessionActivity();
  const tabs = useSyncExternalStore(subscribeToSessionTabs, getSessionTabs);
  const sessions = project.sessions ?? [];
  const ids = sessions.map((session) => session.id);
  const doing = (id: string) => activity.get(id)?.activity ?? 'idle';

  // As on the rows: a question left in the last reply counts only for sessions among the tabs.
  const asksUser = new Set(sessions.filter((session) => session.asksUser && tabs.some((tab) => tab.id === session.id)).map((session) => session.id));
  const waiting = ids.filter((id) => doing(id) === 'waiting'
    || (asksUser.has(id) && doing(id) === 'idle' && !activeSessions.has(id) && !backgroundSessionIds.has(id)));
  const working = ids.filter((id) => doing(id) !== 'idle' || (activeSessions.has(id) && !backgroundSessionIds.has(id)));
  const background = ids.filter((id) => backgroundSessionIds.has(id));
  const news = ids.filter((id) => attentionSessionIds.has(id) && id !== selectedSessionId);

  const status = waiting.length > 0 ? { key: 'waiting', count: waiting.length, color: SESSION_STATUS_COLORS.waiting }
    : working.length > 0 ? { key: 'working', count: working.length, color: SESSION_STATUS_COLORS.working }
    : background.length > 0 ? { key: 'background', count: background.length, color: SESSION_STATUS_COLORS.working }
    : news.length > 0 ? { key: 'news', count: news.length, color: SESSION_STATUS_COLORS.free }
    : null;
  if (!status) return null;

  const label = t(`projectStatus.${status.key}`, { count: status.count });
  return (
    <span className="ml-2 mr-1 flex flex-shrink-0 items-center">
      <Tooltip content={label} position="top">
        <span role="status" aria-label={label} className={cn('block h-2 w-2 rounded-full', status.color)} />
      </Tooltip>
    </span>
  );
}
