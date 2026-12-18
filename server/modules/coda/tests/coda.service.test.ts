import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ensureCodaDir, hideWaitingItem, readCodaSnapshot } from '../coda.service.js';

const withProject = async (run: (project: string, dir: string) => Promise<void>) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'coda-'));
  const dir = path.join(project, '.codecli', 'coda');
  try {
    await run(project, dir);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
};
const put = async (dir: string, name: string, value: unknown) => {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
};
const known = [
  { sessionId: 'a1', name: 'Clima', archived: false },
  { sessionId: 'b2', name: 'Vista', archived: false },
];

test('ensureCodaDir creates the folder with a .gitignore of *', async () => {
  await withProject(async (project, dir) => {
    assert.equal(ensureCodaDir(project), dir);
    assert.equal(await readFile(path.join(dir, '.gitignore'), 'utf8'), '*\n');
  });
});

test('ensureCodaDir leaves an existing .gitignore alone', async () => {
  await withProject(async (project, dir) => {
    await put(dir, '.gitignore', 'mine');
    ensureCodaDir(project);
    assert.equal(await readFile(path.join(dir, '.gitignore'), 'utf8'), 'mine');
  });
});

test('readCodaSnapshot maps a session file', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'a1.json', { nome: 'Clima', aggiornata: '18/12 00:39', compiti: [{ id: 'c1', testo: 'Neve', stato: 'inCorso' }], attesa: ['Scegliere'] });
    const snapshot = readCodaSnapshot(project, known);
    assert.equal(snapshot.sessions.length, 1);
    const [session] = snapshot.sessions;
    assert.equal(session.sessionId, 'a1');
    assert.equal(session.name, 'Clima');
    assert.equal(session.updatedAt, '18/12 00:39');
    assert.deepEqual(session.tasks, [{ id: 'c1', text: 'Neve', state: 'inCorso' }]);
    assert.deepEqual(session.waiting, ['Scegliere']);
    assert.equal(session.error, null);
  });
});

test('a broken file gives an error line and keeps the others', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'a1.json', '{ "nome": ');
    await put(dir, 'b2.json', { nome: 'Vista', compiti: [{ id: 'v1', testo: 'Nebbia', stato: 'inCoda' }] });
    const [broken, fine] = readCodaSnapshot(project, known).sessions;
    assert.equal(broken.sessionId, 'a1');
    assert.equal(typeof broken.error, 'string');
    assert.ok((broken.error ?? '').length > 0);
    assert.deepEqual(broken.tasks, []);
    assert.deepEqual(fine.tasks, [{ id: 'v1', text: 'Nebbia', state: 'inCoda' }]);
  });
});

test('unknown stati and tasks without id are dropped', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'a1.json', { compiti: [{ id: 'c1', testo: 'Sì', stato: 'inPausa' }, { id: 'c2', testo: 'No', stato: 'fatto' }, { testo: 'Senza id', stato: 'inCoda' }] });
    assert.deepEqual(readCodaSnapshot(project, known).sessions[0].tasks, [{ id: 'c1', text: 'Sì', state: 'inPausa' }]);
  });
});

test('files of unknown sessions are ignored and sessions without a file are left out', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'zz.json', { nome: 'Altro' });
    await put(dir, 'b2.json', { nome: 'Vista' });
    assert.deepEqual(readCodaSnapshot(project, known).sessions.map((s) => s.sessionId), ['b2']);
  });
});

test('progetto.json gives user, later and updatedAt', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'progetto.json', { aggiornata: '18/12 01:00', utente: ['Ascoltare la musica'], domani: { Regia: ['Biomi'] } });
    const snapshot = readCodaSnapshot(project, known);
    assert.deepEqual(snapshot.user, ['Ascoltare la musica']);
    assert.deepEqual(snapshot.later, { Regia: ['Biomi'] });
    assert.equal(snapshot.updatedAt, '18/12 01:00');
  });
});

test('a project without progetto.json has empty lists', async () => {
  await withProject(async (project) => {
    const snapshot = readCodaSnapshot(project, known);
    assert.deepEqual([snapshot.user, snapshot.later, snapshot.updatedAt, snapshot.sessions], [[], {}, null, []]);
  });
});

test('the name falls back to the session name when nome is empty', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'a1.json', { nome: '  ', compiti: [] });
    assert.equal(readCodaSnapshot(project, known).sessions[0].name, 'Clima');
  });
});

test('a hidden waiting item leaves the panel while its session keeps it, and comes back once dropped and written again', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'a1.json', { attesa: ['Scegliere il vento', 'Ascoltare la pioggia'] });
    await put(dir, 'progetto.json', { utente: ['Scegliere le cornici'] });
    hideWaitingItem(project, 'a1', 'Scegliere  il vento');
    hideWaitingItem(project, 'utente', 'Scegliere le cornici');
    let snapshot = readCodaSnapshot(project, known);
    assert.deepEqual(snapshot.sessions[0].waiting, ['Ascoltare la pioggia']);
    assert.deepEqual(snapshot.user, []);
    // The session's own file is left as it wrote it.
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'a1.json'), 'utf8')).attesa, ['Scegliere il vento', 'Ascoltare la pioggia']);

    await put(dir, 'a1.json', { attesa: ['Ascoltare la pioggia'] });
    readCodaSnapshot(project, known);
    await put(dir, 'a1.json', { attesa: ['Scegliere il vento'] });
    snapshot = readCodaSnapshot(project, known);
    assert.deepEqual(snapshot.sessions[0].waiting, ['Scegliere il vento']);
    assert.deepEqual(snapshot.user, []);
  });
});

test('a session file being written keeps what was hidden in it', async () => {
  await withProject(async (project, dir) => {
    await put(dir, 'a1.json', { attesa: ['Scegliere il vento'] });
    hideWaitingItem(project, 'a1', 'Scegliere il vento');
    await put(dir, 'a1.json', '{ "attesa": [');
    readCodaSnapshot(project, known);
    await put(dir, 'a1.json', { attesa: ['Scegliere il vento'] });
    assert.deepEqual(readCodaSnapshot(project, known).sessions[0].waiting, []);
  });
});
