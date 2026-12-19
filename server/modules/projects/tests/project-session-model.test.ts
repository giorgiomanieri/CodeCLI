import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { getProjectsWithSessions } from '@/modules/projects/services/projects-with-sessions-fetch.service.js';

const PROJECT_PATH = '/workspace/delegation';

test('a delegated sub-session carries the model of its transcript; other sessions carry none', async () => {
  const previousPath = process.env.DATABASE_PATH;
  const directory = await mkdtemp(path.join(tmpdir(), 'project-session-model-'));
  closeConnection();
  process.env.DATABASE_PATH = path.join(directory, 'auth.db');
  try {
    await initializeDatabase();
    const transcript = path.join(directory, 'child.jsonl');
    await writeFile(transcript, JSON.stringify({ message: { role: 'assistant', model: 'claude-sonnet-5-5' } }) + '\n');

    sessionsDb.createAppSession('parent', 'claude', PROJECT_PATH, 'Parent');
    sessionsDb.createAppSession('child', 'claude', PROJECT_PATH, 'Child');
    getConnection()
      .prepare('UPDATE sessions SET launched_by_session_id = ?, jsonl_path = ? WHERE session_id = ?')
      .run('parent', transcript, 'child');

    const [project] = await getProjectsWithSessions({ skipSynchronization: true });
    const byId = new Map(project.sessions.map((session) => [session.id, session]));
    assert.equal(byId.get('child')?.model, 'claude-sonnet-5-5');
    assert.equal(byId.get('parent')?.model, undefined);
  } finally {
    closeConnection();
    if (previousPath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
test('a Claude session in the list carries when its cache runs out', async () => {
  const previousPath = process.env.DATABASE_PATH;
  const directory = await mkdtemp(path.join(tmpdir(), 'project-session-cache-'));
  closeConnection();
  process.env.DATABASE_PATH = path.join(directory, 'auth.db');
  try {
    await initializeDatabase();
    const transcript = path.join(directory, 'one.jsonl');
    await writeFile(transcript, JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-14T10:00:00.000Z',
      message: { role: 'assistant', model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 5 }, content: [] },
    }) + '\n');
    sessionsDb.createAppSession('one', 'claude', PROJECT_PATH, 'One');
    sessionsDb.createAppSession('two', 'claude', PROJECT_PATH, 'Two');
    getConnection().prepare('UPDATE sessions SET jsonl_path = ? WHERE session_id = ?').run(transcript, 'one');

    const [project] = await getProjectsWithSessions({ skipSynchronization: true });
    const byId = new Map(project.sessions.map((session) => [session.id, session]));
    assert.deepEqual(byId.get('one')?.cache, { lastRequestAt: '2026-12-14T10:00:00.000Z', ttlMs: 3_600_000 });
    assert.equal(byId.get('two')?.cache, null);
  } finally {
    closeConnection();
    if (previousPath === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previousPath;
    await rm(directory, { recursive: true, force: true });
  }
});
