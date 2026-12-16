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
await fs.copyFile(path.join(rootDir, 'scripts', 'release', 'installer.nsh'), path.join(stageDir, 'build', 'installer.nsh'));
await fs.copyFile(path.join(rootDir, 'LICENSE'), path.join(stageDir, 'build', 'license.txt'));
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
  // The libraries only the interface uses are already inside dist. Those named nowhere in the code
  // that runs on Node go, with what they alone bring: tens of thousands of files to install.
  const nodeCode = (await Promise.all(['dist-server', 'shared', 'electron', 'scripts'].map(async (folder) => {
    const files = await fs.readdir(path.join(appDir, folder), { recursive: true });
    return Promise.all(files.filter((name) => /\.[cm]?js$/.test(name)).map((name) => fs.readFile(path.join(appDir, folder, name), 'utf8')));
  }))).flat().join('\n');
  const interfaceOnly = Object.keys(pkg.dependencies).filter((name) => !['\'', '"', '`'].some((quote) => nodeCode.includes(quote + name)));
  console.log(`Solo per l'interfaccia, gia in dist: ${interfaceOnly.join(' ')}`);
  execFileSync('npm', ['uninstall', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', ...interfaceOnly], {
    cwd: appDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  // The app runs the Claude Code and the Codex of the computer it is installed on. The libraries'
  // own copies of them would be about 760 MB that nothing uses.
  const modulesDir = path.join(appDir, 'node_modules');
  for (const [scope, prefix] of [['@anthropic-ai', 'claude-agent-sdk-'], ['@openai', 'codex-']]) {
    for (const name of await fs.readdir(path.join(modulesDir, scope))) {
      if (name.startsWith(prefix) && name !== 'codex-sdk') await fs.rm(path.join(modulesDir, scope, name), { recursive: true });
    }
  }
  // Source maps and type declarations are for who develops the libraries.
  for (const name of await fs.readdir(modulesDir, { recursive: true })) {
    if (/\.(?:map|d\.[cm]?ts)$/.test(name)) await fs.rm(path.join(modulesDir, name), { force: true, recursive: true });
  }
  // A search program that does not start is found out here, not by who searches in the installed app.
  const ripgrep = path.join(modulesDir, '@vscode', `ripgrep-${process.platform}-${process.arch}`, 'bin', process.platform === 'win32' ? 'rg.exe' : 'rg');
  execFileSync(ripgrep, ['--version'], { stdio: 'ignore' });
  // The native modules were just built for this Node, so the app has to run on it.
  await fs.mkdir(path.join(stageDir, 'node'), { recursive: true });
  await fs.copyFile(process.execPath, path.join(stageDir, 'node', path.basename(process.execPath)));}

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
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      license: 'build/license.txt',
      // The languages of the app that the installer's own texts are written in; English for the others.
      installerLanguages: ['en_US', 'it_IT', 'fr_FR', 'es_ES', 'de_DE'],
      installerIcon: 'build/icon.ico',
      uninstallerIcon: 'build/icon.ico',
      createDesktopShortcut: 'always',
      createStartMenuShortcut: true,
      shortcutName: 'CodeCLI',
      runAfterFinish: true,
      include: 'build/installer.nsh',
    },
  },
}, null, 2)}\n`);

console.log(`Launcher pronto in ${path.relative(rootDir, stageDir)} (${isBundled ? 'app completa' : `progetto: ${rootDir}`}, node: ${process.execPath})`);
