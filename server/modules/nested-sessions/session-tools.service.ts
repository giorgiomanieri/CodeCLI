import { projectsDb, sessionsDb } from '@/modules/database/index.js';
import { deleteOrArchiveProject } from '@/modules/projects/index.js';
import { sessionsService } from '@/modules/providers/index.js';
import { AppError } from '@/shared/utils.js';

/** More sessions than an agent can use at once; the newest come first. */
const MAX_LISTED = 200;

type SessionToolsDependencies = {
  isRunning: (sessionId: string) => boolean;
  /** Ends the session's idle terminal, whose Claude would go on writing to a deleted transcript. */
  endTerminal: (sessionId: string) => void;
  /** Whether the session's terminal is on: only then can other sessions write to it. */
  isOpen: (sessionId: string) => boolean;
  /** Whether the server runs a turn of the session outside a terminal: a second Claude would write the same transcript. */
  hasServerTurn: (sessionId: string) => boolean;
  /** Turns the session's terminal on, if it is off, and types the message there. */
  openTerminal: (input: { sessionId: string; projectPath: string; message: string }) => Promise<'ready' | 'delivered' | 'dialog' | 'ended' | 'timeout'>;
  /** Makes every open sidebar read the list again. */
  announce: () => void;
};

type SessionToolSummary = {
  sessionId: string;
  name: string;
  provider: string;
  projectPath: string | null;
  archived: boolean;
  running: boolean;
  open: boolean;
  updatedAt: string | null;
};

type SessionRow = NonNullable<ReturnType<typeof sessionsDb.getSessionById>>;

/**
 * What an agent may do with the sidebar's sessions when the person asks it in
 * the chat, and the permanent removal of a project. Every request is checked
 * whole before anything changes: one wrong id, a session at work or the
 * agent's own session refuses it all. A project's folder is never touched.
 * Used by the nested-sessions tool routes.
 */
export function createSessionToolsService(dependencies: SessionToolsDependencies) {
  const summarize = (row: SessionRow): SessionToolSummary => ({
    sessionId: row.session_id,
    name: row.custom_name?.trim() ?? '',
    provider: row.provider,
    projectPath: row.project_path,
    archived: Boolean(row.isArchived),
    running: dependencies.isRunning(row.session_id),
    open: dependencies.isOpen(row.session_id),
    updatedAt: row.updated_at ?? null,
  });

  const requireProject = (project: string) => {
    const row = project ? projectsDb.getProjectById(project) ?? projectsDb.getProjectPath(project) : null;
    if (!row) throw new AppError(`No project "${project}". Use list_projects to see them.`, { code: 'PROJECT_NOT_FOUND', statusCode: 404 });
    return row;
  };

  const requireSessions = (sessionIds: string[]): SessionRow[] => {
    const rows = [...new Set(sessionIds)].map((sessionId) => {
      const row = sessionsDb.getSessionById(sessionId);
      if (!row) throw new AppError(`No session "${sessionId}". Use list_sessions to see them.`, { code: 'SESSION_NOT_FOUND', statusCode: 404 });
      return row;
    });
    if (rows.length === 0) throw new AppError('Name at least one session.', { code: 'SESSIONS_REQUIRED', statusCode: 400 });
    return rows;
  };

  const refuseBusy = (rows: SessionRow[], callerSessionId: string): void => {
    if (rows.some((row) => row.session_id === callerSessionId)) {
      throw new AppError('This would remove the session you are running in. Leave it out, or let the person do it from the sidebar.', { code: 'SESSION_REMOVES_ITSELF', statusCode: 409 });
    }
    const busy = rows.filter((row) => dependencies.isRunning(row.session_id));
    if (busy.length > 0) {
      const names = busy.map((row) => row.custom_name?.trim() || row.session_id).join(', ');
      throw new AppError(`Still working: ${names}. Nothing was removed.`, { code: 'SESSION_REMOVE_BUSY', statusCode: 409 });
    }
  };

  return {
    list(input: { project: string; archived: boolean }): { sessions: SessionToolSummary[]; total: number } {
      const projectPath = input.project ? requireProject(input.project).project_path : null;
      const rows = projectPath
        ? sessionsDb.getSessionsByProjectPathIncludingArchived(projectPath)
        : [...sessionsDb.getAllSessions(), ...sessionsDb.getArchivedSessions()];
      const shown = rows
        .filter((row) => Boolean(row.isArchived) === input.archived)
        .sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''));
      return { sessions: shown.slice(0, MAX_LISTED).map(summarize), total: shown.length };
    },

    /** Turns a session on so others can write to it, and hands it a message, signed with the caller's name. */
    async open(input: { sessionId: string; message: string; callerSessionId: string }): Promise<{ sessionId: string; name: string; wasOpen: boolean; delivered: boolean }> {
      const [row] = requireSessions([input.sessionId]);
      if (row.session_id === input.callerSessionId) {
        throw new AppError('This is the session you are running in.', { code: 'SESSION_OPENS_ITSELF', statusCode: 409 });
      }
      if (row.provider !== 'claude' || !row.project_path) {
        throw new AppError('Only Claude sessions with a project folder can be opened this way.', { code: 'SESSION_NOT_OPENABLE', statusCode: 409 });
      }
      if (row.isArchived) {
        throw new AppError('This session is archived. Show it again first with archive_sessions, if the user wants it back.', { code: 'SESSION_ARCHIVED', statusCode: 409 });
      }
      const wasOpen = dependencies.isOpen(row.session_id);
      if (!wasOpen && dependencies.hasServerTurn(row.session_id)) {
        throw new AppError('This session is in the middle of a turn. Try again when it is done.', { code: 'SESSION_IN_SERVER_TURN', statusCode: 409 });
      }
      const text = input.message.trim();
      const sender = (input.callerSessionId && sessionsDb.getSessionById(input.callerSessionId)?.custom_name?.trim()) || 'unnamed';
      // Typed at the prompt it would read as the person's own words: it says whose they are.
      const message = text ? `[Message from another CodeCLI session, "${sender}", not typed by the user]\n${text}` : '';
      const outcome = await dependencies.openTerminal({ sessionId: row.session_id, projectPath: row.project_path, message });
      if (outcome === 'dialog') {
        throw new AppError('The session is on, but it waits for the user to answer a request in its chat. The message was not delivered.', { code: 'SESSION_WAITS_FOR_USER', statusCode: 409 });
      }
      if (outcome === 'ended' || outcome === 'timeout') {
        throw new AppError('Claude did not get ready in that session. The message may not have been delivered: check with list_sessions before sending it again.', { code: 'SESSION_OPEN_FAILED', statusCode: 502 });
      }
      return { sessionId: row.session_id, name: row.custom_name?.trim() ?? '', wasOpen, delivered: outcome === 'delivered' };
    },

    async setArchived(input: { sessionIds: string[]; archived: boolean; callerSessionId: string }): Promise<{ sessions: SessionToolSummary[] }> {
      const rows = requireSessions(input.sessionIds);
      if (input.archived) refuseBusy(rows, input.callerSessionId);
      for (const row of rows) sessionsDb.updateSessionIsArchived(row.session_id, input.archived);
      dependencies.announce();
      return { sessions: requireSessions(rows.map((row) => row.session_id)).map(summarize) };
    },

    /** Permanent: the transcripts leave the disk too. */
    async remove(input: { sessionIds: string[]; callerSessionId: string }): Promise<{ deleted: Array<{ sessionId: string; name: string }> }> {
      const rows = requireSessions(input.sessionIds);
      refuseBusy(rows, input.callerSessionId);
      const deleted: Array<{ sessionId: string; name: string }> = [];
      try {
        for (const row of rows) {
          dependencies.endTerminal(row.session_id);
          await sessionsService.deleteOrArchiveSessionById(row.session_id, { force: true, deletedFromDisk: true });
          deleted.push({ sessionId: row.session_id, name: row.custom_name?.trim() ?? '' });
        }
      } finally {
        if (deleted.length > 0) dependencies.announce();
      }
      return { deleted };
    },

    /** Permanent: the project leaves the sidebar with all its sessions; its folder stays as it is. */
    async removeProject(input: { project: string; callerSessionId: string }): Promise<{ projectId: string; path: string; deletedSessions: number }> {
      const project = requireProject(input.project);
      const rows = sessionsDb.getSessionsByProjectPathIncludingArchived(project.project_path);
      refuseBusy(rows, input.callerSessionId);
      for (const row of rows) dependencies.endTerminal(row.session_id);
      await deleteOrArchiveProject(project.project_id, true);
      dependencies.announce();
      return { projectId: project.project_id, path: project.project_path, deletedSessions: rows.length };
    },
  };
}

export type SessionToolsService = ReturnType<typeof createSessionToolsService>;
