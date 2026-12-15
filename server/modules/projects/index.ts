export {
  generateDisplayName,
  getProjectsWithSessions,
} from './services/projects-with-sessions-fetch.service.js';
export { updateProjectDisplayName } from './services/project-management.service.js';
// createProject: used by the worktrees module to register a worktree directory as a switchable project.
export { createProject } from './services/project-management.service.js';
// deleteOrArchiveProject: used by Projects routes and Worktrees cleanup to hide or permanently remove a project.
export { deleteOrArchiveProject, deleteSessionJsonlFilesForProjectPath } from './services/project-delete.service.js';
// createProjectToolsService: the project tools agents have, served by the nested-sessions tool routes.
export { createProjectToolsService, type ProjectToolsService } from './services/project-tools.service.js';
// Moving a session to another project, wired by the server entrypoint.
export { createSessionMoveService } from './services/session-move.service.js';
export { createSessionMovesRouter } from './session-moves.routes.js';
// restoreArchivedProject: used by the worktrees module to re-activate an archived project when its worktree is reopened.
export { restoreArchivedProject } from './services/project-delete.service.js';
