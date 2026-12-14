import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const electronDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJsonPath = path.resolve(electronDir, '..', 'package.json');

const FORBIDDEN = [
  'cloudcli.ai',
  'CloudController',
  'TabsController',
  'launcher/index.html',
  'cloudcli://',
  'CALLBACK_PROTOCOL',
];

function collectSources(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === 'node_modules') continue;
      files.push(...collectSources(path.join(dir, entry.name)));
    } else if (/\.(js|cjs|html)$/.test(entry.name)) {
      files.push(path.join(dir, entry.name));
    }
  }
  return files;
}

function findOffenders(label, text) {
  return FORBIDDEN.filter((needle) => text.includes(needle)).map((needle) => `${label}: ${needle}`);
}

test('electron/ non contiene riferimenti a cloud, ambienti, schede o deep link', () => {
  const offenders = collectSources(electronDir).flatMap((file) => (
    findOffenders(path.relative(electronDir, file), fs.readFileSync(file, 'utf8'))
  ));
  assert.deepEqual(offenders, []);
});

test('la sezione build di package.json non registra il protocollo cloudcli', () => {
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  assert.deepEqual(findOffenders('package.json build', JSON.stringify(pkg.build)), []);
  assert.equal(pkg.build.protocols, undefined);
});
