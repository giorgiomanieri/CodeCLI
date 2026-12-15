// CodeCLI.exe. The installer for everyone carries the whole app and its Node in the exe's own
// resources (codecli-root.json: { bundled: true }), so it runs wherever it was installed. The
// developer's exe is a thin launcher: it runs the app from the project folder recorded at build
// time, so git pull + npm run build update it. Both built by scripts/release/prepare-desktop-launcher.js.
import { app, dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function fail(message) {
  app.whenReady().then(() => {
    dialog.showErrorBox('CodeCLI', message);
    app.quit();
  });
}

let config = null;
try {
  config = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'codecli-root.json'), 'utf8'));
} catch (error) {
  fail(`Configurazione del programma mancante o non valida: ${error.message}`);
}

if (config?.bundled) {
  config.root = path.join(process.resourcesPath, 'codecli');
  config.nodePath = path.join(process.resourcesPath, 'node', process.platform === 'win32' ? 'node.exe' : 'node');
}

if (config) {
  const entry = path.join(config.root, 'electron', 'main.js');
  if (!fs.existsSync(entry)) {
    fail(config.bundled
      ? `L'installazione di CodeCLI è incompleta: manca ${entry}.\nInstalla di nuovo il programma.`
      : `Non trovo CodeCLI in ${config.root}.\nSe hai spostato la cartella, ricrea l'installer con npm run desktop:launcher.`);
  } else {
    // The server runs on the Node that built its native modules, not on Electron's.
    if (config.nodePath && fs.existsSync(config.nodePath)) {
      process.env.ELECTRON_NODE_PATH = config.nodePath;
    }
    import(pathToFileURL(entry).href).catch((error) => {
      fail(`CodeCLI non è partito: ${error && error.stack ? error.stack : error}`);
    });
  }
}
