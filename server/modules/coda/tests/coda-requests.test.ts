import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { codaMessage, createCodaService } from '../coda-requests.service.js';

type Row = { session_id: string; custom_name: string | null; project_path: string | null; provider: string; isArchived: number };

const setup = async (state: Partial<{ open: boolean; turn: boolean; terminal: string; steered: boolean; started: boolean; archived: boolean }> = {}) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'coda-req-'));
  const dir = path.join(project, '.codecli', 'coda');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 's1.json'), JSON.stringify({ nome: 'Clima', compiti: [
    { id: 'c1', testo: 'Neve\nche cade', stato: 'inCorso' },
    { id: 'c2', testo: 'Vento', stato: 'inPausa' },
  ] }));
  const row: Row = { session_id: 's1', custom_name: 'Clima', project_path: project, provider: 'claude', isArchived: state.archived ? 1 : 0 };
  const calls: string[] = [];
  const service = createCodaService({
    findSession: (id) => (id === 's1' ? row : null),
    listSessions: () => [row, { ...row, session_id: 'x9', provider: 'codex' }],
    isOpen: () => state.open ?? false,
    hasServerTurn: () => state.turn ?? false,
    typeInTerminal: async (input) => { calls.push(`terminal:${input.message}`); return (state.terminal ?? 'delivered') as never; },
    steer: async (_id, message) => { calls.push(`steer:${message}`); return state.steered ?? true; },
    runTurn: async (_id, message) => { calls.push(`turn:${message}`); return { started: state.started ?? true, error: state.started === false ? 'busy' : null }; },
  });
  return { project, service, calls, done: () => rm(project, { recursive: true, force: true }) };
};

const code = (error: unknown) => (error as { code?: string }).code;

test('codaMessage flattens newlines', () => {
  assert.equal(codaMessage('pause', { id: 'c1', text: 'Neve\nche cade', state: 'inCorso' }), '[CodeCLI queue] pause task c1: «Neve che cade»');
});

test('types into an open terminal', async () => {
  const s = await setup({ open: true });
  try {
    assert.deepEqual(await s.service.send({ sessionId: 's1', taskId: 'c1', action: 'pause' }), { via: 'terminal' });
    assert.deepEqual(s.calls, ['terminal:[CodeCLI queue] pause task c1: «Neve che cade»']);
  } finally { await s.done(); }
});

test('steers a running server turn', async () => {
  const s = await setup({ turn: true });
  try {
    assert.deepEqual(await s.service.send({ sessionId: 's1', taskId: 'c2', action: 'resume' }), { via: 'turn' });
    assert.deepEqual(s.calls, ['steer:[CodeCLI queue] resume task c2: «Vento»']);
  } finally { await s.done(); }
});

test('starts a turn when the session is idle, or when the steer is refused', async () => {
  const idle = await setup();
  const late = await setup({ turn: true, steered: false });
  try {
    assert.deepEqual(await idle.service.send({ sessionId: 's1', taskId: 'c1', action: 'pause' }), { via: 'new-turn' });
    assert.deepEqual(await late.service.send({ sessionId: 's1', taskId: 'c1', action: 'pause' }), { via: 'new-turn' });
    assert.equal(late.calls.length, 2);
  } finally { await idle.done(); await late.done(); }
});

test('a dialog in the terminal is refused with CODA_SESSION_WAITS_FOR_USER', async () => {
  const s = await setup({ open: true, terminal: 'dialog' });
  try {
    await assert.rejects(s.service.send({ sessionId: 's1', taskId: 'c1', action: 'pause' }), (e) => code(e) === 'CODA_SESSION_WAITS_FOR_USER');
  } finally { await s.done(); }
});

test('a failed turn is refused with CODA_NOT_DELIVERED', async () => {
  const s = await setup({ started: false });
  try {
    await assert.rejects(s.service.send({ sessionId: 's1', taskId: 'c1', action: 'pause' }), (e) => code(e) === 'CODA_NOT_DELIVERED');
  } finally { await s.done(); }
});

test('unknown sessions and tasks, archived sessions and wrong states are refused', async () => {
  const s = await setup();
  const archived = await setup({ archived: true });
  try {
    await assert.rejects(s.service.send({ sessionId: 'nope', taskId: 'c1', action: 'pause' }), (e) => code(e) === 'CODA_SESSION_NOT_FOUND');
    await assert.rejects(s.service.send({ sessionId: 's1', taskId: 'zz', action: 'pause' }), (e) => code(e) === 'CODA_TASK_NOT_FOUND');
    await assert.rejects(s.service.send({ sessionId: 's1', taskId: 'c2', action: 'pause' }), (e) => code(e) === 'CODA_TASK_STATE');
    await assert.rejects(s.service.send({ sessionId: 's1', taskId: 'c1', action: 'resume' }), (e) => code(e) === 'CODA_TASK_STATE');
    await assert.rejects(s.service.send({ sessionId: 's1', taskId: 'c1', action: 'stop' as never }), (e) => code(e) === 'CODA_ACTION');
    await assert.rejects(archived.service.send({ sessionId: 's1', taskId: 'c1', action: 'pause' }), (e) => code(e) === 'CODA_SESSION_ARCHIVED');
    assert.deepEqual(s.calls, []);
  } finally { await s.done(); await archived.done(); }
});

test('the snapshot lists only the Claude sessions of the project', async () => {
  const s = await setup();
  try {
    const snapshot = s.service.snapshot(s.project);
    assert.deepEqual(snapshot.sessions.map((x) => x.sessionId), ['s1']);
    assert.equal(snapshot.sessions[0].tasks.length, 2);
  } finally { await s.done(); }
});

test('hides a waiting item only of a known session or of the project list', async () => {
  const s = await setup();
  try {
    await writeFile(path.join(s.project, '.codecli', 'coda', 's1.json'), JSON.stringify({ attesa: ['Scegliere il vento'] }));
    assert.deepEqual(s.service.hideWaiting({ projectPath: s.project, source: 's1', text: 'Scegliere il vento' }), { hidden: true });
    assert.deepEqual(s.service.snapshot(s.project).sessions[0].waiting, []);
    assert.equal(code(catchError(() => s.service.hideWaiting({ projectPath: s.project, source: 'x9', text: 'a' }))), 'CODA_SESSION_NOT_FOUND');
    assert.equal(code(catchError(() => s.service.hideWaiting({ projectPath: s.project, source: 'utente', text: ' ' }))), 'CODA_ITEM_REQUIRED');
    assert.deepEqual(s.service.hideWaiting({ projectPath: s.project, source: 'utente', text: 'Cornici' }), { hidden: true });
  } finally { await s.done(); }
});

const catchError = (run: () => unknown): unknown => {
  try { run(); } catch (error) { return error; }
  return null;
};
