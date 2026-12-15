import { useTranslation } from 'react-i18next';

import { Tooltip } from '@/shared/ui';
import { cn } from '@/shared/utils';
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
 * answer, work or still have background work. It shows the most pressing of
 * the three, in the colours of the session rows. Its own component so that the
 * frequent activity updates redraw the dot and not the project. Rendered by
 * SidebarProjectItem.
 */
export default function ProjectStatusDot({ project, selectedSessionId, activeSessions, backgroundSessionIds, attentionSessionIds }: ProjectStatusDotProps) {
  const { t } = useTranslation('sidebar');
  const activity = useAllSessionActivity();
  const ids = (project.sessions ?? []).map((session) => session.id);
  const doing = (id: string) => activity.get(id)?.activity ?? 'idle';

  const waiting = ids.filter((id) => doing(id) === 'waiting' || (attentionSessionIds.has(id) && id !== selectedSessionId));
  const working = ids.filter((id) => doing(id) !== 'idle' || (activeSessions.has(id) && !backgroundSessionIds.has(id)));
  const background = ids.filter((id) => backgroundSessionIds.has(id));

  const status = waiting.length > 0 ? { key: 'waiting', count: waiting.length, color: 'bg-amber-500' }
    : working.length > 0 ? { key: 'working', count: working.length, color: 'bg-emerald-600 dark:bg-emerald-400' }
    : background.length > 0 ? { key: 'background', count: background.length, color: 'bg-purple-500 dark:bg-purple-400' }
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
