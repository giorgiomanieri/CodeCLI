import type { TFunction } from 'i18next';

import type {
  LLMProvider,
  Project,
  ProjectSession,
  ProjectSortOrder,
  SessionTitleSearchResult,
  SessionWithProvider,
  SettingsProject,
} from '@/shared/types';
import { getSidebarOrderTakenAt, getSortTime } from '@/modules/sidebar/utils/sidebarOrder';

// Presentation data the sidebar derives from a session before rendering its row.
type SessionViewModel = {
  isActive: boolean;
  sessionName: string;
  messageCount: number;
};

export const formatCompactAge = (
  dateString: string | null | undefined,
  currentTime: Date,
  t: TFunction,
): string => {
  if (!dateString) return '';

  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';

  const minutes = Math.floor(Math.max(0, currentTime.getTime() - date.getTime()) / 60000);
  if (minutes < 1) return t('time.compact.underMinute');
  if (minutes < 60) return t('time.compact.minutes', { value: minutes });

  const hours = Math.floor(minutes / 60);
  return hours < 24
    ? t('time.compact.hours', { value: hours })
    : t('time.compact.days', { count: Math.floor(hours / 24) });
};

/** A short date and time in the app's language. Used by the sidebar's session rows (when one last ran) and project rows. */
export const formatDateTime = (dateString: string | null | undefined, language: string): string => {
  const date = new Date(dateString ?? '');
  return Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
};

const getCreatedTimestamp = (session: SessionWithProvider): string => {
  return String(session.createdAt || session.created_at || '');
};

const getUpdatedTimestamp = (session: SessionWithProvider): string => {
  return String(session.lastActivity || '');
};

const getSessionProvider = (session: ProjectSession): LLMProvider => {
  const provider = session.__provider ?? session.provider;
  return typeof provider === 'string' && provider.trim()
    ? provider as LLMProvider
    : 'claude';
};

const getSessionDate = (session: SessionWithProvider): Date => {
  return new Date(getUpdatedTimestamp(session) || getCreatedTimestamp(session) || 0);
};

const getSessionName = (session: SessionWithProvider, t: TFunction): string => {
  return session.summary || session.name || t('projects.newSession');
};

export const createSessionViewModel = (
  session: SessionWithProvider,
  currentTime: Date,
  t: TFunction,
): SessionViewModel => {
  const sessionDate = getSessionDate(session);
  const diffInMinutes = Math.floor((currentTime.getTime() - sessionDate.getTime()) / (1000 * 60));

  return {
    isActive: diffInMinutes < 10,
    sessionName: getSessionName(session, t),
    messageCount: Number(session.messageCount || 0),
  };
};

/**
 * Cached against the project object, not its id.
 *
 * Every sidebar render asks for each project's sessions, and this builds a new
 * array of new session objects. Without the cache the array is a different
 * reference each time, which is enough on its own to defeat the memo boundary
 * on every project and session row. `useProjectsState` always replaces a
 * project rather than mutating it, so a stale entry is unreachable: a changed
 * project is a different key. Asking for a new order is the one other thing
 * that outdates a list, so each entry remembers the order it was sorted under.
 */
const sortedSessionsByProject = new WeakMap<Project, { takenAt: number; sessions: SessionWithProvider[] }>();

/** A project's sessions, newest first as of the last order the person asked for (see sidebarOrder). */
export const getAllSessions = (project: Project): SessionWithProvider[] => {
  const cached = sortedSessionsByProject.get(project);
  if (cached && cached.takenAt === getSidebarOrderTakenAt()) {
    return cached.sessions;
  }

  const sessions = (project.sessions || []).map((session) => ({
    ...session,
    __provider: getSessionProvider(session),
  })).sort(
    (a, b) => {
      const timeA = getSortTime(a.id, getSessionDate(a).getTime());
      const timeB = getSortTime(b.id, getSessionDate(b).getTime());
      // Two of the same moment need an order of their own: the server's changes as they work.
      return timeB - timeA || (timeA > 0 ? a.id.localeCompare(b.id) : 0);
    },
  );

  sortedSessionsByProject.set(project, { takenAt: getSidebarOrderTakenAt(), sessions });
  return sessions;
};

/** When a project's latest session last changed, null for one without sessions. Used by the sort and by the project rows. */
export const getProjectLastActivity = (project: Project): Date | null => {
  // The list keeps its order while sessions work, so its first row need not be the latest.
  const latest = getAllSessions(project).reduce((time, session) => Math.max(time, getSessionDate(session).getTime() || 0), 0);
  return latest > 0 ? new Date(latest) : null;
};

const getProjectSortTime = (project: Project): number =>
  getSortTime(`project:${project.projectId}`, getProjectLastActivity(project)?.getTime() ?? 0);

export const sortProjects = (
  projects: Project[],
  projectSortOrder: ProjectSortOrder,
): Project[] => {
  const byName = [...projects];

  byName.sort((projectA, projectB) => {
    // Star order now comes from backend `projects.isStarred`.
    const aStarred = Boolean(projectA.isStarred);
    const bStarred = Boolean(projectB.isStarred);

    if (aStarred && !bStarred) {
      return -1;
    }

    if (!aStarred && bStarred) {
      return 1;
    }

    const byTime = projectSortOrder === 'date' ? getProjectSortTime(projectB) - getProjectSortTime(projectA) : 0;
    return byTime || (projectA.displayName || projectA.projectId).localeCompare(projectB.displayName || projectB.projectId);
  });

  return byName;
};

/**
 * The projects a search leaves: whole when their name or path matches, else with the sessions whose
 * title does. `titleResults` are the server's matches, which also cover the pages not loaded yet.
 */
export const filterProjects = (
  projects: Project[],
  searchFilter: string,
  titleResults: SessionTitleSearchResult[] = [],
): Project[] => {
  const normalizedSearch = searchFilter.trim().toLowerCase();
  if (!normalizedSearch) {
    return projects;
  }

  return projects.flatMap((project) => {
    const displayName = (project.displayName || project.projectId).toLowerCase();
    // `project.path`/`fullPath` is the most useful search target now that the
    // folder-derived name is gone; fall back to displayName above.
    const searchPath = (project.path || project.fullPath || '').toLowerCase();
    if (displayName.includes(normalizedSearch) || searchPath.includes(normalizedSearch)) {
      return [project];
    }

    const sessions = (project.sessions ?? []).filter((session) =>
      String(session.summary || session.name || '').toLowerCase().includes(normalizedSearch));
    const loadedIds = new Set((project.sessions ?? []).map((session) => session.id));
    const furtherSessions: ProjectSession[] = titleResults
      .filter((result) => result.projectId === project.projectId && !loadedIds.has(result.sessionId))
      .map((result) => ({
        id: result.sessionId,
        summary: result.sessionTitle,
        provider: result.provider as LLMProvider,
        lastActivity: result.lastActivity ?? undefined,
      }));
    const matches = [...sessions, ...furtherSessions];
    return matches.length > 0
      ? [{ ...project, sessions: matches, sessionMeta: { ...project.sessionMeta, total: matches.length, hasMore: false } }]
      : [];
  });
};

export const normalizeProjectForSettings = (project: Project): SettingsProject => {
  const fallbackPath =
    typeof project.fullPath === 'string' && project.fullPath.length > 0
      ? project.fullPath
      : typeof project.path === 'string'
        ? project.path
        : '';

  // Legacy SettingsProject still expects a `name` field; use the projectId so
  // downstream consumers that rely on a stable identifier continue to work.
  return {
    name: project.projectId,
    displayName:
      typeof project.displayName === 'string' && project.displayName.trim().length > 0
        ? project.displayName
        : project.projectId,
    fullPath: fallbackPath,
    path:
      typeof project.path === 'string' && project.path.length > 0
        ? project.path
        : fallbackPath,
  };
};

/** Display names for the providers a session row can belong to. */
export const PROVIDER_LABELS: Record<LLMProvider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  cursor: 'Cursor',
  opencode: 'OpenCode',
};
