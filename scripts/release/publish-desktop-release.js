#!/usr/bin/env node
// Publishes the installer built by `npm run desktop:exe` and the Android app built by `npm run android:apk` as the GitHub release v<version>.
// The installed apps propose it at their next start (electron/appUpdater.js).
// Usage: npm run desktop:publish -- [path of a file with the release notes]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ANDROID_INFO, checkAndroidApk, checkNewerApp, describeAndroidApk } from './build-android.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { version } = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const installer = path.join(rootDir, 'release', 'desktop', `CodeCLI-Setup-${version}.exe`);
const notesFile = process.argv[2];
const git = (...args) => execFileSync('git', args, { cwd: rootDir, encoding: 'utf8' }).trim();

if (!fs.existsSync(installer)) throw new Error(`Missing ${installer}: run npm run desktop:exe first.`);
if (git('status', '--porcelain')) throw new Error('There are uncommitted changes: the release would not match its source.');
const apk = checkAndroidApk();
const app = describeAndroidApk();
const published = await fetch('https://github.com/giorgiomanieri/CodeCLI/releases/latest/download/CodeCLI-Android.json');
// Only a release without it is a 404: any other failure says nothing about the app that is out.
if (!published.ok && published.status !== 404) throw new Error(`The published Android app could not be checked (HTTP ${published.status}): try again.`);
checkNewerApp(published.ok ? await published.json() : null, app);
fs.writeFileSync(ANDROID_INFO, `${JSON.stringify(app)}\n`);
const commit = git('rev-parse', 'HEAD');
git('fetch', '--quiet', 'origin', 'main');
if (git('rev-parse', 'FETCH_HEAD') !== commit) throw new Error('This commit is not the one on origin/main: push it first.');

execFileSync('gh', [
  'release', 'create', `v${version}`, installer, apk, ANDROID_INFO,
  '--repo', 'giorgiomanieri/CodeCLI',
  '--target', commit,
  '--title', `CodeCLI ${version}`,
  '--latest',
  ...(notesFile ? ['--notes-file', path.resolve(notesFile)] : ['--generate-notes']),
], { cwd: rootDir, stdio: 'inherit' });
