import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import Database from 'better-sqlite3';

import {
  backupSqliteDatabase,
  findLegacyLoginItems,
  IMPORT_DONE_MESSAGE,
  LEGACY_LOGIN_ITEM_NAME,
  offerLegacyImport,
} from '../startup/legacyImport.js';

const nodeRuntime = { command: process.execPath, env: {} };
const backupDatabase = (source, target) => backupSqliteDatabase(source, target, nodeRuntime);

const openDatabases = [];

async function makeHome(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'codecli-import-'));
  t.after(async () => {
    // Windows does not delete a database file that is still open.
    for (const db of openDatabases.splice(0)) db.close();
    await fs.rm(home, { recursive: true, force: true });
  });
  return { home, dataDir: path.join(home, '.codecli'), legacyDir: path.join(home, '.cloudcli') };
}

/** A CloudCLI that is running: WAL journal, rows not yet checkpointed into auth.db, connection open. */
async function writeCloudCli(t, legacyDir) {
  await fs.mkdir(path.join(legacyDir, 'assets'), { recursive: true });
  const db = new Database(path.join(legacyDir, 'auth.db'));
  openDatabases.push(db);
  db.pragma('journal_mode = WAL');
  db.pragma('wal_autocheckpoint = 0');
  db.exec('CREATE TABLE users (name TEXT)');
  db.prepare('INSERT INTO users VALUES (?)').run('giorgio');
  await fs.writeFile(path.join(legacyDir, 'assets', 'a.png'), 'png');
  await fs.writeFile(path.join(legacyDir, 'claude-hooks.json'), '{"port":3001}');
  await fs.writeFile(path.join(legacyDir, 'desktop-owned-server.json'), '{}');
  return db;
}

const readUsers = (file) => {
  const db = new Database(file, { readonly: true });
  try {
    return db.prepare('SELECT name FROM users').all().map((row) => row.name);
  } finally {
    db.close();
  }
};

test('primo avvio con CloudCLI acceso: copia coerente del database (backup SQLite) e degli allegati, originali intatti', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);
  let asked = 0;

  const result = await offerLegacyImport({ dataDir, legacyDir, ask: async () => { asked += 1; return true; }, backupDatabase });

  assert.equal(result, 'imported');
  assert.equal(asked, 1);
  // Il descrittore degli hook e il server di CloudCLI restano suoi; nessuna cartella temporanea resta.
  assert.deepEqual((await fs.readdir(dataDir)).sort(), ['assets', 'auth.db']);
  assert.deepEqual((await fs.readdir(path.dirname(dataDir))).sort(), ['.cloudcli', '.codecli']);
  // The row lives only in CloudCLI's WAL: a raw copy of auth.db would miss it.
  assert.deepEqual(readUsers(path.join(dataDir, 'auth.db')), ['giorgio']);
  assert.equal(await fs.readFile(path.join(dataDir, 'assets', 'a.png'), 'utf8'), 'png');
  assert.deepEqual(readUsers(path.join(legacyDir, 'auth.db')), ['giorgio'], 'copia, non spostamento');
});

test('un\'importazione fallita non lascia ~/.codecli: la domanda torna al prossimo avvio', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);
  const failing = async () => { throw new Error('disco pieno'); };

  await assert.rejects(offerLegacyImport({ dataDir, legacyDir, ask: async () => true, backupDatabase: failing }), /disco pieno/);
  assert.deepEqual((await fs.readdir(path.dirname(dataDir))).sort(), ['.cloudcli']);

  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask: async () => true, backupDatabase }), 'imported');
});

test('rifiutata l\'importazione si crea la cartella vuota e la domanda non torna', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);

  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask: async () => false, backupDatabase }), 'declined');
  assert.deepEqual(await fs.readdir(dataDir), []);
  let asked = false;
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask: async () => { asked = true; return true; }, backupDatabase }), 'exists');
  assert.equal(asked, false);
});

test('senza CloudCLI, o con ~/.codecli già presente, non chiede nulla', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  const ask = async () => assert.fail('non deve chiedere');
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask, backupDatabase }), 'no-legacy');

  await writeCloudCli(t, legacyDir);
  await fs.mkdir(dataDir);
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask, backupDatabase }), 'exists');
});

test('il messaggio dopo l\'importazione avvisa delle preferenze del browser e della porta nuova', () => {
  assert.equal(
    IMPORT_DONE_MESSAGE,
    'Importati login e impostazioni. Le preferenze del browser (tema, caratteri) vanno reimpostate perché l\'indirizzo è cambiato (porta 3011).',
  );
});

test('avvio con Windows: si toglie la vecchia voce ai.cloudcli.desktop solo se avvia questo eseguibile', () => {
  const execPath = 'C:\\Programmi\\CodeCLI\\CodeCLI.exe';
  const own = { name: LEGACY_LOGIN_ITEM_NAME, path: 'c:/programmi/codecli/codecli.exe', args: ['--hidden'], enabled: true };
  const cloudcli = { name: LEGACY_LOGIN_ITEM_NAME, path: 'C:\\Programmi\\CloudCLI\\CloudCLI.exe', args: [], enabled: true };
  const current = { name: 'com.codecli.desktop', path: execPath, args: ['--hidden'], enabled: true };

  assert.equal(LEGACY_LOGIN_ITEM_NAME, 'ai.cloudcli.desktop');
  assert.deepEqual(findLegacyLoginItems([own, cloudcli, current], execPath), [own]);
  assert.deepEqual(findLegacyLoginItems([cloudcli, current], execPath), []);
  assert.deepEqual(findLegacyLoginItems(undefined, execPath), []);
});
