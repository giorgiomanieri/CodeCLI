import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, projectsDb, sessionsDb } from '@/modules/database/index.js';

import { createSessionToolsService } from '../session-tools.service.js';

type Setup = {
  tools: ReturnType<typeof createSessionToolsService>;
  project: string;
  transcript: (id: string) => string;
  running: Set<string>;
  ended: string[];
  announced: () => number;
};

/** A project with the sessions `a`, `b` and `c`, each with its transcript. */
async function withSessions(run: (setup: Setup) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'session-tools-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'auth.db');
  await initializeDatabase();
  try {
    const project = path.join(root, 'negozio');
    await mkdir(project);
    const transcript = (id: string) => path.join(root, `${id}.jsonl`);
    for (const id of ['a', 'b', 'c']) {
      await writeFile(transcript(id), '{}\n');
      sessionsDb.createSession(id, 'claude', project, `Sessione ${id}`, undefined, undefined, transcript(id));
    }
    const running = new Set<string>();
    const ended: string[] = [];
    let announcements = 0;
    const tools = createSessionToolsService({
      isRunning: (id) => running.has(id),
      endTerminal: (id) => { ended.push(id); },
      announce: () => { announcements += 1; },
    });
    await run({ tools, project, transcript, running, ended, announced: () => announcements });
  } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
}

const ids = (list: { sessions: Array<{ sessionId: string }> }) => list.sessions.map((session) => session.sessionId).sort();

test('an agent archives sessions, which keeps their conversation, and shows them again', async () => {
  await withSessions(async ({ tools, project, transcript, announced }) => {
    await tools.setArchived({ sessionIds: ['a', 'b'], archived: true, callerSessionId: 'c' });
    assert.deepEqual(ids(tools.list({ project, archived: false })), ['c']);
    assert.deepEqual(ids(tools.list({ project: '', archived: true })), ['a', 'b']);
    assert.ok(existsSync(transcript('a')));
    await tools.setArchived({ sessionIds: ['a'], archived: false, callerSessionId: 'c' });
    assert.deepEqual(ids(tools.list({ project: '', archived: false })), ['a', 'c']);
    assert.equal(announced(), 2);
  });
});

test('deleted sessions leave the list and the disk, their terminals ended', async () => {
  await withSessions(async ({ tools, transcript, ended }) => {
    assert.deepEqual(await tools.remove({ sessionIds: ['a', 'a'], callerSessionId: 'c' }), { deleted: [{ sessionId: 'a', name: 'Sessione a' }] });
    assert.equal(sessionsDb.getSessionById('a'), null);
    assert.equal(existsSync(transcript('a')), false);
    assert.equal(existsSync(transcript('b')), true);
    assert.deepEqual(ended, ['a']);
  });
});

test('one wrong session refuses the whole request', async () => {
  await withSessions(async ({ tools, project, running, announced }) => {
    running.add('b');
    await assert.rejects(tools.remove({ sessionIds: ['a', 'b'], callerSessionId: '' }), { code: 'SESSION_REMOVE_BUSY' });
    await assert.rejects(tools.remove({ sessionIds: ['a', 'nessuna'], callerSessionId: '' }), { code: 'SESSION_NOT_FOUND' });
    await assert.rejects(tools.remove({ sessionIds: ['a', 'c'], callerSessionId: 'c' }), { code: 'SESSION_REMOVES_ITSELF' });
    await assert.rejects(tools.remove({ sessionIds: [], callerSessionId: '' }), { code: 'SESSIONS_REQUIRED' });
    await assert.rejects(tools.removeProject({ project, callerSessionId: '' }), { code: 'SESSION_REMOVE_BUSY' });
    running.clear();
    await assert.rejects(tools.removeProject({ project, callerSessionId: 'c' }), { code: 'SESSION_REMOVES_ITSELF' });
    assert.deepEqual(ids(tools.list({ project, archived: false })), ['a', 'b', 'c']);
    assert.equal(announced(), 0);
  });
});

test('a deleted project goes with its sessions, archived ones too, and keeps its folder', async () => {
  await withSessions(async ({ tools, project, transcript }) => {
    sessionsDb.updateSessionIsArchived('b', true);
    assert.equal((await tools.removeProject({ project, callerSessionId: 'altrove' })).deletedSessions, 3);
    assert.equal(projectsDb.getProjectPath(project), null);
    assert.ok(existsSync(project));
    assert.equal(existsSync(transcript('b')), false);
  });
});
