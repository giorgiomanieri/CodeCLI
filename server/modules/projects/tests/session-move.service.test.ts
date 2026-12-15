import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, projectsDb, sessionsDb } from '@/modules/database/index.js';

import { createSessionMoveService } from '../services/session-move.service.js';

test('a moved session takes its nested ones along and stays in the new project', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'session-move-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'auth.db');
  await initializeDatabase();
  try {
    const [from, to, gone] = ['uno', 'due', 'tre'].map((name) => path.join(root, name));
    await mkdir(from);
    await mkdir(to);
    const transcript = path.join(root, 'native.jsonl');
    await writeFile(transcript, '');
    const projectId = (folder: string) => projectsDb.createProjectPath(folder).project?.project_id ?? '';
    const [target, missing] = [projectId(to), projectId(gone)];
    const id = sessionsDb.createSession('native', 'claude', from, undefined, undefined, undefined, transcript);
    sessionsDb.createAppSession('child', 'claude', from);
    sessionsDb.nestSessionUnder('child', id);
    sessionsDb.createAppSession('codex-1', 'codex', from);

    let running: string | null = null;
    const ended: string[] = [];
    let announced = 0;
    const service = createSessionMoveService({
      isRunning: (sessionId) => sessionId === running,
      endTerminal: (sessionId) => { ended.push(sessionId); },
      announce: () => { announced += 1; },
    });
    const pathOf = (sessionId: string) => sessionsDb.getSessionById(sessionId)?.project_path;

    running = 'child';
    assert.throws(() => service.move(id, target), { code: 'SESSION_MOVE_BUSY' });
    running = null;
    assert.throws(() => service.move(id, missing), { code: 'SESSION_MOVE_FOLDER_MISSING' });
    assert.throws(() => service.move('codex-1', target), { code: 'SESSION_MOVE_UNSUPPORTED' });
    assert.throws(() => service.move('nessuna', target), { code: 'SESSION_NOT_FOUND' });
    assert.deepEqual([ended, announced, pathOf(id)], [[], 0, from]);

    assert.equal(service.move(id, target).moved, 2);
    assert.deepEqual([pathOf(id), pathOf('child')], [to, to]);
    assert.deepEqual([ended.sort(), announced], [['child', id].sort(), 1]);

    // The transcript still names the folder it was started in: a scan must not take the session back.
    sessionsDb.createSession('native', 'claude', from, undefined, undefined, undefined, transcript);
    assert.equal(pathOf(id), to);

    sessionsDb.createForkedSession({
      sessionId: 'fork', provider: 'claude', projectPath: to, customName: null, providerSessionId: 'fork-native',
      jsonlPath: transcript, forkedFromSessionId: id, model: null, effort: null,
    });
    sessionsDb.createSession('fork-native', 'claude', from, undefined, undefined, undefined, transcript);
    assert.equal(pathOf('fork'), to);
  } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
});
