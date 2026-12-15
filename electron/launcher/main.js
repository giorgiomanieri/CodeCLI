// CodeCLI.exe. The installer for everyone carries the whole app and its Node in the exe's own
// resources (codecli-root.json: { bundled: true }), so it runs wherever it was installed. The
// developer's exe is a thin launcher: it runs the app from the project folder recorded at build
// time, so git pull + npm run build update it. Both built by scripts/release/prepare-desktop-launcher.js.
import { app, dialog } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The app's own texts (electron/i18n.js) are in the folder that may be the missing one.
const TEXTS = {
  en: {
    config: 'The program configuration is missing or not valid:',
    incomplete: 'The CodeCLI installation is incomplete. Install the program again. Missing:',
    moved: 'CodeCLI was not found. If you moved its folder, build the installer again with npm run desktop:launcher. Missing:',
    notStarted: 'CodeCLI did not start:',
  },
  fr: {
    config: 'La configuration du programme est absente ou non valide :',
    incomplete: 'L’installation de CodeCLI est incomplète. Réinstallez le programme. Élément manquant :',
    moved: 'CodeCLI est introuvable. Si vous avez déplacé son dossier, recréez le programme d’installation avec npm run desktop:launcher. Élément manquant :',
    notStarted: 'CodeCLI n’a pas démarré :',
  },
  es: {
    config: 'La configuración del programa falta o no es válida:',
    incomplete: 'La instalación de CodeCLI está incompleta. Vuelve a instalar el programa. Falta:',
    moved: 'No se encuentra CodeCLI. Si has movido su carpeta, vuelve a crear el instalador con npm run desktop:launcher. Falta:',
    notStarted: 'CodeCLI no se ha iniciado:',
  },
  de: {
    config: 'Die Programmkonfiguration fehlt oder ist ungültig:',
    incomplete: 'Die CodeCLI-Installation ist unvollständig. Installiere das Programm neu. Es fehlt:',
    moved: 'CodeCLI wurde nicht gefunden. Wenn du den Ordner verschoben hast, erstelle das Installationsprogramm neu mit npm run desktop:launcher. Es fehlt:',
    notStarted: 'CodeCLI ist nicht gestartet:',
  },
  it: {
    config: 'La configurazione del programma manca o non è valida:',
    incomplete: 'L’installazione di CodeCLI è incompleta. Installa di nuovo il programma. Manca:',
    moved: 'CodeCLI non si trova. Se hai spostato la cartella, ricrea l’installer con npm run desktop:launcher. Manca:',
    notStarted: 'CodeCLI non è partito:',
  },
};

function fail(key, detail) {
  app.whenReady().then(() => {
    const language = app.getLocale().split('-')[0];
    dialog.showErrorBox('CodeCLI', `${(TEXTS[language] || TEXTS.en)[key]}\n\n${detail}`);
    app.quit();
  });
}

let config = null;
try {
  config = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'codecli-root.json'), 'utf8'));
} catch (error) {
  fail('config', error.message);
}

if (config?.bundled) {
  config.root = path.join(process.resourcesPath, 'codecli');
  config.nodePath = path.join(process.resourcesPath, 'node', process.platform === 'win32' ? 'node.exe' : 'node');
}

if (config) {
  const entry = path.join(config.root, 'electron', 'main.js');
  if (!fs.existsSync(entry)) {
    fail(config.bundled ? 'incomplete' : 'moved', entry);
  } else {
    // The server runs on the Node that built its native modules, not on Electron's.
    if (config.nodePath && fs.existsSync(config.nodePath)) {
      process.env.ELECTRON_NODE_PATH = config.nodePath;
    }
    import(pathToFileURL(entry).href).catch((error) => {
      fail('notStarted', error && error.stack ? error.stack : error);
    });
  }
}
