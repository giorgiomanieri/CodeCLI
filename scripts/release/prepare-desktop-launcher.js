#!/usr/bin/env node
// Stages the CodeCLI.exe launcher (electron/launcher/main.js) in .desktop-build/launcher.
// The exe runs CodeCLI from this project folder with this Node, both recorded here.
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const stageDir = path.join(rootDir, '.desktop-build', 'launcher');
const pkg = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const electronVersion = JSON.parse(
  readFileSync(path.join(rootDir, 'node_modules', 'electron', 'package.json'), 'utf8'),
).version;

for (const required of ['dist/index.html', 'dist-server/server/index.js']) {
  await fs.access(path.join(rootDir, required)).catch(() => {
    throw new Error(`Manca ${required}: esegui prima npm run build.`);
  });
}

await fs.rm(stageDir, { recursive: true, force: true });
await fs.mkdir(path.join(stageDir, 'build'), { recursive: true });
await fs.copyFile(path.join(rootDir, 'electron', 'launcher', 'main.js'), path.join(stageDir, 'main.js'));
await fs.copyFile(path.join(rootDir, 'electron', 'assets', 'logo-windows.ico'), path.join(stageDir, 'build', 'icon.ico'));
await fs.writeFile(
  path.join(stageDir, 'codecli-root.json'),
  `${JSON.stringify({ root: rootDir, nodePath: process.execPath }, null, 2)}\n`,
);
await fs.writeFile(path.join(stageDir, 'package.json'), `${JSON.stringify({
  name: 'codecli-launcher',
  productName: pkg.build.productName,
  version: pkg.version,
  description: 'CodeCLI',
  author: 'CodeCLI',
  license: pkg.license,
  type: 'module',
  main: 'main.js',
  build: {
    appId: pkg.build.appId,
    productName: pkg.build.productName,
    electronVersion,
    asar: true,
    artifactName: 'CodeCLI-Setup-${version}.${ext}',
    directories: { output: '../../release/desktop', buildResources: 'build' },
    files: ['main.js', 'codecli-root.json', 'package.json'],
    win: { icon: 'build/icon.ico', target: ['nsis'], executableName: 'CodeCLI' },
    nsis: {
      oneClick: true,
      perMachine: false,
      installerIcon: 'build/icon.ico',
      uninstallerIcon: 'build/icon.ico',
      createDesktopShortcut: 'always',
      createStartMenuShortcut: true,
      shortcutName: 'CodeCLI',
      runAfterFinish: true,
    },
  },
}, null, 2)}\n`);

console.log(`Launcher pronto in ${path.relative(rootDir, stageDir)} (progetto: ${rootDir}, node: ${process.execPath})`);
