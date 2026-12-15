// CodeCLI.exe: a thin launcher. It runs the app straight from the project folder
// recorded at build time (codecli-root.json), so git pull + npm run build update
// CodeCLI without rebuilding this exe. Built by scripts/release/prepare-desktop-launcher.js.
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

if (config) {
  const entry = path.join(config.root, 'electron', 'main.js');
  if (!fs.existsSync(entry)) {
    fail(`Non trovo CodeCLI in ${config.root}.\nSe hai spostato la cartella, ricrea l'installer con npm run desktop:exe.`);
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
