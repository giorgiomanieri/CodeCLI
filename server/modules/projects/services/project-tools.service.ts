import fs from 'node:fs/promises';
import path from 'node:path';

import { projectsDb } from '@/modules/database/index.js';
import { deleteOrArchiveProject, restoreArchivedProject } from '@/modules/projects/services/project-delete.service.js';
import { createProject, updateProjectDisplayName } from '@/modules/projects/services/project-management.service.js';
import { generateDisplayName } from '@/modules/projects/services/projects-with-sessions-fetch.service.js';
import type { ProjectRepositoryRow } from '@/shared/types.js';
import { AppError } from '@/shared/utils.js';

const MAX_NAME_LENGTH = 120;

type ProjectToolSummary = { projectId: string; name: string; path: string; archived: boolean; starred: boolean };

const isFolder = (folder: string) => fs.stat(folder).then((stats) => stats.isDirectory(), () => false);

/**
 * What an agent may do with the sidebar's projects when the person asks it in
 * the chat. Nothing here deletes: archiving hides a project and can be undone.
 * Used by the nested-sessions tool routes; `announce` makes every open sidebar
 * read the list again.
 */
export function createProjectToolsService({ announce }: { announce: () => void }) {
  const summarize = async (row: ProjectRepositoryRow): Promise<ProjectToolSummary> => ({
    projectId: row.project_id,
    name: row.custom_project_name?.trim() || await generateDisplayName(path.basename(row.project_path) || row.project_path, row.project_path),
    path: row.project_path,
    archived: Boolean(row.isArchived),
    starred: Boolean(row.isStarred),
  });

  /** `project` is an id or the folder's path. */
  const requireProject = (project: string): ProjectRepositoryRow => {
    const row = project ? projectsDb.getProjectById(project) ?? projectsDb.getProjectPath(project) : null;
    if (!row) throw new AppError(`No project "${project}". Use list_projects to see them.`, { code: 'PROJECT_NOT_FOUND', statusCode: 404 });
    return row;
  };

  const finish = async (projectId: string): Promise<ProjectToolSummary> => {
    announce();
    return summarize(requireProject(projectId));
  };

  return {
    async list(): Promise<ProjectToolSummary[]> {
      return Promise.all([...projectsDb.getProjectPaths(), ...projectsDb.getArchivedProjectPaths()].map(summarize));
    },

    async add(input: { path: string; name: string; createFolder: boolean }): Promise<ProjectToolSummary> {
      // createProject makes a missing folder: a mistyped path must not leave one behind.
      if (input.path && !input.createFolder && !await isFolder(input.path)) {
        throw new AppError(`The folder "${input.path}" does not exist. Pass createFolder to create it.`, { code: 'PROJECT_FOLDER_NOT_FOUND', statusCode: 404 });
      }
      const name = input.name.trim().slice(0, MAX_NAME_LENGTH);
      const { outcome, project } = await createProject({ projectPath: input.path, customName: name || null });
      // One that comes back from the archive keeps its old name otherwise.
      if (outcome === 'reactivated_archived' && name) updateProjectDisplayName(project.projectId, name);
      return finish(project.projectId);
    },

    async rename(input: { project: string; name: string }): Promise<ProjectToolSummary> {
      const { project_id: projectId } = requireProject(input.project);
      const name = input.name.trim().slice(0, MAX_NAME_LENGTH);
      if (!name) throw new AppError('A name is required.', { code: 'PROJECT_NAME_REQUIRED', statusCode: 400 });
      updateProjectDisplayName(projectId, name);
      return finish(projectId);
    },

    async setArchived(input: { project: string; archived: boolean }): Promise<ProjectToolSummary> {
      const { project_id: projectId } = requireProject(input.project);
      if (input.archived) await deleteOrArchiveProject(projectId, false);
      else restoreArchivedProject(projectId);
      return finish(projectId);
    },
  };
}

export type ProjectToolsService = ReturnType<typeof createProjectToolsService>;
