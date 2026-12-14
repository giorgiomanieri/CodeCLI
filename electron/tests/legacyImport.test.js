import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { offerLegacyImport } from '../startup/legacyImport.js';

async function makeHome(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'codecli-import-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return { home, dataDir: path.join(home, '.codecli'), legacyDir: path.join(home, '.cloudcli') };
}

async function writeCloudCli(legacyDir) {
  await fs.mkdir(path.join(legacyDir, 'assets'), { recursive: true });
  await fs.writeFile(path.join(legacyDir, 'auth.db'), 'db');
  await fs.writeFile(path.join(legacyDir, 'assets', 'a.png'), 'png');
  await fs.writeFile(path.join(legacyDir, 'claude-hooks.json'), '{"port":3001}');
  await fs.writeFile(path.join(legacyDir, 'desktop-owned-server.json'), '{}');
}

test('primo avvio con CloudCLI: chiede, copia login e allegati e lascia gli originali', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(legacyDir);
  let asked = 0;

  const result = await offerLegacyImport({ dataDir, legacyDir, ask: async () => { asked += 1; return true; } });

  assert.equal(result, 'imported');
  assert.equal(asked, 1);
  assert.equal(await fs.readFile(path.join(dataDir, 'auth.db'), 'utf8'), 'db');
  assert.equal(await fs.readFile(path.join(dataDir, 'assets', 'a.png'), 'utf8'), 'png');
  // Il descrittore degli hook e il server di CloudCLI restano suoi.
  assert.deepEqual((await fs.readdir(dataDir)).sort(), ['assets', 'auth.db']);
  assert.equal(await fs.readFile(path.join(legacyDir, 'auth.db'), 'utf8'), 'db', 'copia, non spostamento');
});

test('rifiutata l\'importazione si crea la cartella vuota e la domanda non torna', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  await writeCloudCli(legacyDir);

  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask: async () => false }), 'declined');
  assert.deepEqual(await fs.readdir(dataDir), []);
  let asked = false;
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask: async () => { asked = true; return true; } }), 'exists');
  assert.equal(asked, false);
});

test('senza CloudCLI, o con ~/.codecli già presente, non chiede nulla', async (t) => {
  const { dataDir, legacyDir } = await makeHome(t);
  const ask = async () => assert.fail('non deve chiedere');
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask }), 'no-legacy');

  await writeCloudCli(legacyDir);
  await fs.mkdir(dataDir);
  assert.equal(await offerLegacyImport({ dataDir, legacyDir, ask }), 'exists');
});
