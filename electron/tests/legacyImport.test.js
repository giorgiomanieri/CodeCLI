import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import Database from 'better-sqlite3';

import {
  backupSqliteDatabase,
  countSqliteUsers,
  findLegacyLoginItems,
  IMPORT_DONE_MESSAGE,
  LEGACY_IMPORT_STATE_FILE,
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

/** Il database vuoto che il server crea in ~/.codecli quando parte prima dell'importazione. */
function writeFreshCodeCliDatabase(dataDir) {
  const db = new Database(path.join(dataDir, 'auth.db'));
  try {
    db.exec('CREATE TABLE users (name TEXT)');
  } finally {
    db.close();
  }
}

const readState = async (dataDir) => JSON.parse(await fs.readFile(path.join(dataDir, LEGACY_IMPORT_STATE_FILE), 'utf8'));
const countUsers = (file) => countSqliteUsers(file, nodeRuntime);
const deps = (extra) => ({ backupDatabase, countUsers, stopServer: async () => {}, ...extra });

test('primo avvio con CloudCLI acceso: copia coerente del database (backup SQLite) e degli allegati, originali intatti', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);
  const order = [];

  const result = await offerLegacyImport({
    dataDir,
    legacyDir,
    ...deps({
      ask: async () => { order.push('ask'); return true; },
      stopServer: async () => { order.push('stop'); },
      backupDatabase: async (source, target) => { order.push('backup'); await backupDatabase(source, target); },
    }),
  });

  assert.equal(result, 'imported');
  assert.deepEqual(order, ['ask', 'stop', 'backup'], 'il server si ferma prima di toccare i dati');
  // Il descrittore degli hook e il server di CloudCLI restano suoi; nessuna cartella temporanea resta.
  assert.deepEqual((await fs.readdir(dataDir)).sort(), ['assets', 'auth.db', LEGACY_IMPORT_STATE_FILE]);
  assert.deepEqual((await fs.readdir(path.dirname(dataDir))).sort(), ['.cloudcli', '.codecli']);
  assert.equal((await readState(dataDir)).decision, 'imported');
  // The row lives only in CloudCLI's WAL: a raw copy of auth.db would miss it.
  assert.deepEqual(readUsers(path.join(dataDir, 'auth.db')), ['giorgio']);
  assert.equal(await fs.readFile(path.join(dataDir, 'assets', 'a.png'), 'utf8'), 'png');
  assert.deepEqual(readUsers(path.join(legacyDir, 'auth.db')), ['giorgio'], 'copia, non spostamento');
});

test('il database vuoto creato dal server in ~/.codecli si sostituisce con quello di CloudCLI', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);
  await fs.mkdir(path.join(dataDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(dataDir, 'assets', 'nuovo.png'), 'nuovo');
  writeFreshCodeCliDatabase(dataDir);

  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ...deps({ ask: async () => true }) }), 'imported');
  assert.deepEqual(readUsers(path.join(dataDir, 'auth.db')), ['giorgio']);
  assert.equal(await fs.readFile(path.join(dataDir, 'assets', 'a.png'), 'utf8'), 'png');
  assert.equal(await fs.readFile(path.join(dataDir, 'assets', 'nuovo.png'), 'utf8'), 'nuovo');
});

test('un\'importazione fallita non scrive lo stato: la domanda torna al prossimo avvio anche con ~/.codecli presente', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);
  const failing = async () => { throw new Error('disco pieno'); };

  await assert.rejects(offerLegacyImport({ dataDir, legacyDir, ...deps({ ask: async () => true, backupDatabase: failing }) }), /disco pieno/);
  await assert.rejects(fs.stat(path.join(dataDir, LEGACY_IMPORT_STATE_FILE)));
  assert.deepEqual((await fs.readdir(path.dirname(dataDir))).filter((name) => name.includes('.import-')), []);

  // Intanto il server è partito e ha creato ~/.codecli con un database vuoto.
  await fs.mkdir(dataDir, { recursive: true });
  writeFreshCodeCliDatabase(dataDir);
  let asked = 0;
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ...deps({ ask: async () => { asked += 1; return true; } }) }), 'imported');
  assert.equal(asked, 1);
  assert.deepEqual(readUsers(path.join(dataDir, 'auth.db')), ['giorgio']);
});

test('se il server non si ferma non si importa nulla e la domanda torna', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);
  await fs.mkdir(dataDir, { recursive: true });
  writeFreshCodeCliDatabase(dataDir);
  const stopServer = async () => { throw new Error('server acceso'); };

  await assert.rejects(offerLegacyImport({ dataDir, legacyDir, ...deps({ ask: async () => true, stopServer }) }), /server acceso/);
  assert.deepEqual(readUsers(path.join(dataDir, 'auth.db')), []);
  assert.deepEqual((await fs.readdir(dataDir)).sort(), ['auth.db']);
});

test('rifiutata l\'importazione lo stato lo ricorda e la domanda non torna', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(t, legacyDir);

  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ...deps({ ask: async () => false }) }), 'declined');
  assert.deepEqual(await fs.readdir(dataDir), [LEGACY_IMPORT_STATE_FILE]);
  assert.equal((await readState(dataDir)).decision, 'declined');
  const ask = async () => assert.fail('non deve chiedere');
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ...deps({ ask }) }), 'done');
});

test('senza CloudCLI, o con utenti già registrati in CodeCLI, non chiede nulla e non tocca i dati', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  const ask = async () => assert.fail('non deve chiedere');
  const stopServer = async () => assert.fail('non deve fermare il server');
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ...deps({ ask, stopServer }) }), 'no-legacy');

  await writeCloudCli(t, legacyDir);
  await fs.mkdir(dataDir);
  const db = new Database(path.join(dataDir, 'auth.db'));
  db.exec('CREATE TABLE users (name TEXT)');
  db.prepare('INSERT INTO users VALUES (?)').run('maria');
  db.close();
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ...deps({ ask, stopServer }) }), 'in-use');
  assert.deepEqual(readUsers(path.join(dataDir, 'auth.db')), ['maria']);
});

test('conta gli utenti di un database, zero se la tabella non c\'è ancora', async (t) => {
  const { home } = await makeHome(t);
  const file = path.join(home, 'x.db');
  const db = new Database(file);
  db.close();
  assert.equal(await countUsers(file), 0);
  const again = new Database(file);
  again.exec('CREATE TABLE users (name TEXT)');
  again.prepare('INSERT INTO users VALUES (?)').run('a');
  again.prepare('INSERT INTO users VALUES (?)').run('b');
  again.close();
  assert.equal(await countUsers(file), 2);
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
