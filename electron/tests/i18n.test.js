import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { getLanguage, LANGUAGES, loadLanguage, pickLanguage, saveLanguage, t, TEXTS } from '../i18n.js';

const electronDir = path.join(import.meta.dirname, '..');
const placeholders = (text) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();

test('every desktop text exists in every language, with the same placeholders', () => {
  for (const [key, texts] of Object.entries(TEXTS)) {
    assert.equal(texts.length, LANGUAGES.length, key);
    for (const text of texts) {
      assert.ok(text.trim(), key);
      assert.deepEqual(placeholders(text), placeholders(texts[0]), `${key}: ${text}`);
    }
  }
});

test('every text the desktop app asks for exists', () => {
  const files = ['agentsBusy', 'desktopNotifications', 'desktopWindow', 'localServer', 'main', 'trayMenu', 'viewHost', 'startup/flow', 'startup/legacyImport'];
  for (const file of files) {
    const source = fs.readFileSync(path.join(electronDir, `${file}.js`), 'utf8');
    for (const [, key] of source.matchAll(/\b(?:t|guarded)\('(\w+)'/g)) assert.ok(TEXTS[key], `${file}: ${key}`);
  }
});

test('the language follows the interface, then the system, then English', () => {
  assert.equal(pickLanguage([null, 'ja-JP', 'de-AT', 'it']), 'de');
  assert.equal(pickLanguage(['ko']), 'en');

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'codecli-language-')), 'language.json');
  loadLanguage(file, ['fr-FR']);
  assert.equal(getLanguage(), 'fr');
  assert.equal(saveLanguage(file, 'it'), true);
  assert.equal(saveLanguage(file, 'it'), false);
  assert.equal(t('about', { app: 'CodeCLI' }), 'Informazioni su CodeCLI');
  loadLanguage(file, ['fr-FR']);
  assert.equal(getLanguage(), 'it');
});
