import fs from 'node:fs';

import { projectsDb, sessionsDb } from '@/modules/database/index.js';
import { AppError } from '@/shared/utils.js';

type SessionMoveDependencies = {
  isRunning: (sessionId: string) => boolean;
  /** Ends the session's idle terminal, which runs in the folder of the old project. */
  endTerminal: (sessionId: string) => void;
  /** Makes every open sidebar read the list again. */
  announce: () => void;
};

/**
 * Moves a session, with those nested under it, to another project: from its next
 * message Claude resumes it in that project's folder. Claude's own files stay
 * where they are; it finds a session by id from any folder. Other agents are
 * not known to, so theirs stay put. Used by the session-moves route.
 */
export function createSessionMoveService(dependencies: SessionMoveDependencies) {
  return {
    move(sessionId: string, projectId: string): { sessionId: string; projectId: string; moved: number } {
      const session = sessionId ? sessionsDb.getSessionById(sessionId) : null;
      if (!session) throw new AppError('Session not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
      const project = projectId ? projectsDb.getProjectById(projectId) : null;
      if (!project) throw new AppError('Project not found.', { code: 'PROJECT_NOT_FOUND', statusCode: 404 });

      // Claude would not start in a folder that is gone.
      if (!fs.statSync(project.project_path, { throwIfNoEntry: false })?.isDirectory()) {
        throw new AppError('The folder of this project no longer exists.', { code: 'SESSION_MOVE_FOLDER_MISSING', statusCode: 409 });
      }

      const family = sessionsDb.getSessionFamilyIds(sessionId);
      if (family.some((id) => sessionsDb.getSessionById(id)?.provider !== 'claude')) {
        throw new AppError('Only Claude sessions can be moved.', { code: 'SESSION_MOVE_UNSUPPORTED', statusCode: 409 });
      }
      if (family.some(dependencies.isRunning)) {
        throw new AppError('The session is working. Move it when it has finished.', { code: 'SESSION_MOVE_BUSY', statusCode: 409 });
      }

      family.forEach(dependencies.endTerminal);
      sessionsDb.moveSessionsToProject(family, project.project_path);
      dependencies.announce();
      return { sessionId, projectId, moved: family.length };
    },
  };
}
