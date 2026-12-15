#!/usr/bin/env node
// Stages CodeCLI.exe (electron/launcher/main.js) in .desktop-build/launcher.
// With --bundled the exe carries the built app, its production dependencies and this Node, and
// runs on any Windows PC from any folder. Without, it runs CodeCLI from this project folder.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const stageDir = path.join(rootDir, '.desktop-build', 'launcher');
const pkg = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const isBundled = process.argv.includes('--bundled');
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
  `${JSON.stringify(isBundled ? { bundled: true } : { root: rootDir, nodePath: process.execPath }, null, 2)}\n`,
);

if (isBundled) {
  const appDir = path.join(stageDir, 'codecli');
  await fs.mkdir(path.join(appDir, 'scripts'), { recursive: true });
  for (const entry of ['dist', 'dist-server', 'public', 'shared', 'electron', 'LICENSE', 'package-lock.json', 'scripts/fix-node-pty.js']) {
    await fs.cp(path.join(rootDir, entry), path.join(appDir, entry), {
      recursive: true,
      filter: (source) => !source.startsWith(path.join(rootDir, 'electron', 'tests')),
    });
  }
  // Without the lifecycle scripts of a git checkout; the dependencies' own still run.
  const scripts = { ...pkg.scripts };
  for (const name of ['postinstall', 'prepare', 'prepublishOnly']) delete scripts[name];
  await fs.writeFile(path.join(appDir, 'package.json'), `${JSON.stringify({ ...pkg, scripts }, null, 2)}\n`);
  execFileSync('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: appDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  // The native modules were just built for this Node, so the app has to run on it.
  await fs.mkdir(path.join(stageDir, 'node'), { recursive: true });
  await fs.copyFile(process.execPath, path.join(stageDir, 'node', path.basename(process.execPath)));
  await fs.copyFile(
    path.join(rootDir, 'scripts', 'release', 'installer.nsh'),
    path.join(stageDir, 'build', 'installer.nsh'),
  );
}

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
    artifactName: isBundled ? 'CodeCLI-Setup-${version}.${ext}' : 'CodeCLI-Dev-Setup-${version}.${ext}',
    directories: { output: '../../release/desktop', buildResources: 'build' },
    files: ['main.js', 'codecli-root.json', 'package.json'],
    ...(isBundled ? {
      extraResources: [
        { from: 'codecli', to: 'codecli', filter: ['**/*'] },
        // A folder called node_modules at the root of a copy is left out unless it is named.
        { from: 'codecli/node_modules', to: 'codecli/node_modules', filter: ['**/*'] },
        { from: 'node', to: 'node', filter: ['**/*'] },
      ],
    } : {}),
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
      ...(isBundled ? { include: 'build/installer.nsh' } : {}),
    },
  },
}, null, 2)}\n`);

console.log(`Launcher pronto in ${path.relative(rootDir, stageDir)} (${isBundled ? 'app completa' : `progetto: ${rootDir}`}, node: ${process.execPath})`);
