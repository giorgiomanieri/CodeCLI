import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkAndroidApk } from '../../scripts/release/build-android.js';

const OURS = 'ab'.repeat(32);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'codecli-apk-'));
const apk = path.join(folder, 'CodeCLI-Android.apk');
const certificate = path.join(folder, 'certificate.json');
const check = (fingerprint, source = 'tree1') => checkAndroidApk({ apk, certificate, source, readFingerprint: () => fingerprint });

test.beforeEach(() => {
  fs.writeFileSync(apk, 'apk');
  fs.writeFileSync(`${apk}.source`, 'tree1');
  fs.writeFileSync(certificate, JSON.stringify({ sha256: OURS }));
});
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));

test('the APK signed with our key goes out', () => {
  assert.equal(check(OURS), apk);
});

test('a release without the APK stops', () => {
  fs.rmSync(apk);
  assert.throws(() => check(OURS), /android:apk/);
});

test('an APK signed with another key stops', () => {
  assert.throws(() => check('cd'.repeat(32)), /another key/);
  assert.throws(() => check(null), /another key/);
});

test('an APK built from an earlier app stops', () => {
  assert.throws(() => check(OURS, 'tree2'), /changed/);
  fs.rmSync(`${apk}.source`);
  assert.throws(() => check(OURS), /changed/);
});

test('nothing goes out before the key exists', () => {
  fs.rmSync(certificate);
  assert.throws(() => check(OURS), /signing key/);
});
