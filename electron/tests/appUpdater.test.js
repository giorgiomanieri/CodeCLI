import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { AppUpdater, isNewerVersion, readRelease } from '../appUpdater.js';
import { loadLanguage } from '../i18n.js';

loadLanguage('', ['it']);

const INSTALLER = Buffer.from('installer');
const URL_PREFIX = 'https://github.com/giorgiomanieri/CodeCLI/releases/download/v2.0.0/';
const release = (asset = {}) => ({
  tag_name: 'v2.0.0',
  body: '## Novità\n\n* **chat:** barra ([#1](https://example.com))',
  assets: [{
    name: 'CodeCLI-Setup-2.0.0.exe',
    browser_download_url: `${URL_PREFIX}CodeCLI-Setup-2.0.0.exe`,
    digest: `sha256:${createHash('sha256').update(INSTALLER).digest('hex')}`,
    size: INSTALLER.length,
    ...asset,
  }],
});

let directory;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'codecli-updater-')); });
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

function setup({ answers = [], latest = release(), status = 200, file = INSTALLER, visible = true, canClose = true } = {}) {
  const seen = { asked: [], launched: [], quits: 0, downloads: 0 };
  const options = { visible, canClose };
  const updater = new AppUpdater({
    currentVersion: '1.0.0',
    directory: path.join(directory, 'updates'),
    settingsPath: path.join(directory, 'updates.json'),
    ask: async (question) => { seen.asked.push(question); return answers.shift() ?? question.buttons.length - 1; },
    isWindowVisible: () => options.visible,
    confirmClosing: async () => options.canClose,
    quit: () => { seen.quits += 1; },
    launch: async (installer) => { seen.launched.push(installer); },
    fetchImpl: async (url) => {
      if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify(latest), { status });
      seen.downloads += 1;
      return new Response(file);
    },
  });
  return { updater, seen, options };
}

test('versions are compared by number', () => {
  assert.equal(isNewerVersion('1.10.0', '1.9.9'), true);
  assert.equal(isNewerVersion('v1.9.9', '1.9.9'), false);
  assert.equal(isNewerVersion('1.9.8', '1.9.9'), false);
});

test('a release counts only with an installer from this repository and its fingerprint', () => {
  assert.equal(readRelease(release(), '1.0.0').version, '2.0.0');
  assert.equal(readRelease(release(), '1.0.0').notes, 'Novità\n\n• chat: barra (#1)');
  assert.equal(readRelease(release(), '2.0.0'), null);
  assert.equal(readRelease(release({ digest: null }), '1.0.0'), null);
  assert.equal(readRelease(release({ name: 'other.exe' }), '1.0.0'), null);
  assert.equal(readRelease(release({ browser_download_url: 'https://example.com/CodeCLI-Setup-2.0.0.exe' }), '1.0.0'), null);
});

test('update now downloads, starts the installer and quits', async () => {
  const { updater, seen } = setup({ answers: [0] });
  await updater.checkAtStartup();
  assert.deepEqual(seen.asked[0].buttons, ['Aggiorna ora', 'Salta questa versione', 'Più tardi']);
  assert.deepEqual(fs.readFileSync(seen.launched[0]), INSTALLER);
  assert.equal(seen.quits, 1);
});

test('a damaged download is never started', async () => {
  const { updater, seen } = setup({ answers: [0], file: Buffer.from('altro') });
  await assert.rejects(updater.checkAtStartup(), /danneggiato/);
  assert.deepEqual(seen.launched, []);
  assert.deepEqual(fs.readdirSync(path.join(directory, 'updates')), []);
  assert.equal(updater.getState().isBusy, false);
});

test('with agents at work it can wait, and the download is kept', async () => {
  const { updater, seen, options } = setup({ answers: [0, 0], canClose: false });
  await updater.checkAtStartup();
  assert.equal(seen.quits, 0);
  options.canClose = true;
  await updater.checkNow();
  assert.equal(seen.quits, 1);
  assert.equal(seen.downloads, 1);
});

test('a skipped version is not proposed again at startup, but is from the tray', async () => {
  await setup({ answers: [1] }).updater.checkAtStartup();
  const { updater, seen } = setup();
  await updater.checkAtStartup();
  assert.equal(seen.asked.length, 0);
  await updater.checkNow();
  assert.equal(seen.asked.length, 1);
});

test('started hidden, it asks at startup all the same, and not again when the window opens', async () => {
  const { updater, seen, options } = setup({ visible: false });
  await updater.checkAtStartup();
  assert.equal(seen.asked.length, 1);
  options.visible = true;
  await updater.offerWhenVisible();
  assert.equal(seen.asked.length, 1);
});

test('started hidden, update now installs before the server is started', async () => {
  const { updater, seen } = setup({ visible: false, answers: [0] });
  await updater.checkAtStartup();
  assert.equal(seen.launched.length, 1);
  assert.equal(seen.quits, 1);
});

test('without releases or without network the startup stays silent', async () => {
  for (const status of [404, 500]) {
    const { updater, seen } = setup({ status });
    await updater.checkAtStartup();
    assert.equal(seen.asked.length, 0);
  }
  const { updater, seen } = setup({ status: 404 });
  await updater.checkNow();
  assert.equal(seen.asked[0].message, 'CodeCLI 1.0.0 è la versione più recente');
});

test('while the app is open a new version is marked without a question', async () => {
  const { updater, seen } = setup();
  await updater.checkQuietly();
  assert.equal(updater.getState().version, '2.0.0');
  assert.equal(seen.asked.length, 0);
});
