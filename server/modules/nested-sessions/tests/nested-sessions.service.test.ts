import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, initializeDatabase, sessionsDb } from '@/modules/database/index.js';
import { sessionSynchronizerService } from '@/modules/providers/index.js';

import { createNestedSessionsService } from '../nested-sessions.service.js';

async function withDatabase(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'nested-sessions-'));
  const previous = process.env.DATABASE_PATH;
  closeConnection();
  process.env.DATABASE_PATH = path.join(root, 'auth.db');
  await initializeDatabase();
  try {
    await run(root);
  } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    await rm(root, { recursive: true, force: true });
  }
}

function setup() {
  const announced: string[] = [];
  const turns: Array<[string, string]> = [];
  const service = createNestedSessionsService({
    announce: async (sessionId) => { announced.push(sessionId); },
    isRunning: () => false,
    isOpen: () => false,
    runTurn: async (sessionId, prompt) => { turns.push([sessionId, prompt]); return { started: true, error: null }; },
  });
  return { announced, turns, service };
}

test('a nested session is named, announced and stays under its parent after its transcript is scanned', async () => {
  await withDatabase(async (root) => {
    const { announced, turns, service } = setup();
    sessionsDb.createAppSession('parent', 'claude', root);

    const { sessionId, started } = await service.create({ parentSessionId: 'parent', name: 'Pino' });
    assert.equal(started, false);
    assert.deepEqual(turns, []);
    assert.deepEqual(announced, [sessionId]);

    const row = sessionsDb.getSessionById(sessionId);
    assert.equal(row?.launched_by_session_id, 'parent');
    assert.equal(row?.custom_name, 'Pino');
    assert.deepEqual(service.list('parent').map((child) => child.name), ['Pino']);

    // The scan derives parents from transcripts, where nothing tells about this one.
    const transcript = path.join(root, `${row?.provider_session_id}.jsonl`);
    await writeFile(transcript, `${JSON.stringify({
      type: 'user', sessionId: row?.provider_session_id, cwd: root, timestamp: new Date().toISOString(), message: { role: 'user', content: 'ciao' },
    })}\n`);
    await sessionSynchronizerService.synchronizeProviderFile('claude', transcript);
    assert.equal(sessionsDb.getSessionById(sessionId)?.launched_by_session_id, 'parent');
    assert.equal(sessionsDb.getSessionById(sessionId)?.custom_name, 'Pino');
  });
});

test('with a prompt the first turn runs at once', async () => {
  await withDatabase(async (root) => {
    const { turns, service } = setup();
    sessionsDb.createAppSession('parent', 'claude', root);
    const { sessionId, started } = await service.create({ parentSessionId: 'parent', name: 'Pino', prompt: 'conta i file' });
    assert.equal(started, true);
    assert.deepEqual(turns, [[sessionId, 'conta i file']]);
  });
});

test('nesting stops at three levels, and needs a parent', async () => {
  await withDatabase(async (root) => {
    const { service } = setup();
    sessionsDb.createAppSession('parent', 'claude', root);
    let parentSessionId = 'parent';
    for (let level = 0; level < 3; level += 1) {
      ({ sessionId: parentSessionId } = await service.create({ parentSessionId, name: `L${level}` }));
    }
    await assert.rejects(service.create({ parentSessionId, name: 'too deep' }), /levels deep/);
    await assert.rejects(service.create({ parentSessionId: 'missing', name: 'x' }), /not found/);
  });
});
