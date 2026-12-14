import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { APP_NAME, APP_USER_MODEL_ID, appDataDir, DEFAULT_PORT, legacyAppDataDir, readAppEnv } from '../appIdentity.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('il nome, l\'id e la porta sono quelli di CodeCLI, non di CloudCLI', () => {
  assert.equal(APP_NAME, 'CodeCLI');
  assert.equal(APP_USER_MODEL_ID, 'com.codecli.desktop');
  assert.equal(DEFAULT_PORT, 3011);
});

test('i dati stanno in ~/.codecli; ~/.cloudcli resta di CloudCLI', () => {
  assert.equal(appDataDir('/home/u'), path.join('/home/u', '.codecli'));
  assert.equal(legacyAppDataDir('/home/u'), path.join('/home/u', '.cloudcli'));
});

test('le variabili CODECLI_* vincono, CLOUDCLI_* fa da ripiego', () => {
  assert.equal(readAppEnv('SERVER_PORT', { CODECLI_SERVER_PORT: '1', CLOUDCLI_SERVER_PORT: '2' }), '1');
  assert.equal(readAppEnv('SERVER_PORT', { CLOUDCLI_SERVER_PORT: '2' }), '2');
  assert.equal(readAppEnv('SERVER_PORT', {}), undefined);
});

test('package.json: nome, productName e appId di CodeCLI', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'codecli');
  assert.equal(pkg.productName, 'CodeCLI');
  assert.equal(pkg.build.appId, 'com.codecli.desktop');
  assert.equal(pkg.build.productName, 'CodeCLI');
  assert.deepEqual(Object.keys(pkg.bin), ['codecli']);
});
