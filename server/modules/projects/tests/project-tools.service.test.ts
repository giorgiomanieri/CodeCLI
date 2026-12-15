import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase } from '@/modules/database/index.js';

import { createProjectToolsService } from '../services/project-tools.service.js';

test('an agent adds, renames, archives and restores a project, and the sidebars are told', async () => {
  // Not under the temp folder, which a project path may not be in.
  const root = await mkdtemp(path.join(process.cwd(), '.project-tools-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(await mkdtemp(path.join(os.tmpdir(), 'project-tools-')), 'auth.db');
  await initializeDatabase();
  try {
    let announced = 0;
    const tools = createProjectToolsService({ announce: () => { announced += 1; } });

    const missing = path.join(root, 'sbagliato');
    await assert.rejects(tools.add({ path: missing, name: '', createFolder: false }), { code: 'PROJECT_FOLDER_NOT_FOUND' });
    await assert.rejects(access(missing));
    assert.equal(announced, 0);

    const added = await tools.add({ path: path.join(root, 'nuovo'), name: 'Negozio', createFolder: true });
    assert.equal(added.name, 'Negozio');
    assert.equal((await tools.rename({ project: added.projectId, name: ' Bottega ' })).name, 'Bottega');
    assert.equal((await tools.setArchived({ project: added.path, archived: true })).archived, true);
    assert.deepEqual((await tools.list()).map(({ name, archived }) => [name, archived]), [['Bottega', true]]);

    // Adding an archived folder again brings it back, with the name asked for.
    const back = await tools.add({ path: added.path, name: 'Negozio 2', createFolder: false });
    assert.deepEqual([back.projectId, back.name, back.archived], [added.projectId, 'Negozio 2', false]);
    assert.equal((await tools.setArchived({ project: added.projectId, archived: false })).archived, false);
    assert.equal(announced, 5);
    await assert.rejects(tools.rename({ project: 'nessuno', name: 'x' }), { code: 'PROJECT_NOT_FOUND' });
    await assert.rejects(tools.rename({ project: added.projectId, name: ' ' }), { code: 'PROJECT_NAME_REQUIRED' });
  } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
});
