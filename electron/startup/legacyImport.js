import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKUP_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'backup-sqlite.mjs');
const BACKUP_TIMEOUT_MS = 120000;

/** Mostrato una volta, a importazione riuscita: le preferenze del browser restano all'indirizzo vecchio. */
export const IMPORT_DONE_MESSAGE = 'Importati login e impostazioni. Le preferenze del browser (tema, caratteri) vanno reimpostate perché l\'indirizzo è cambiato (porta 3011).';

/** Il nome con cui l'app si registrava in "Avvia con Windows" prima di chiamarsi CodeCLI. */
export const LEGACY_LOGIN_ITEM_NAME = 'ai.cloudcli.desktop';

/** In ~/.codecli: {decision: 'imported'|'declined'}, scritto solo a importazione riuscita o rifiutata. */
export const LEGACY_IMPORT_STATE_FILE = 'legacy-import.json';

const exists = (target) => fs.stat(target).then(() => true, () => false);
const normalizePath = (value) => String(value || '').replace(/\\/g, '/').toLowerCase();

/**
 * Copia auth.db con l'API di backup di SQLite (better-sqlite3) in un processo Node a
 * parte: il modulo nativo è compilato per il Node del server, non per Electron. Con
 * CloudCLI acceso la copia resta coerente, journal WAL compreso.
 *
 * @param {string} source
 * @param {string} target
 * @param {{command: string, env: Record<string, string>}} runtime
 */
export function backupSqliteDatabase(source, target, runtime) {
  return new Promise((resolve, reject) => {
    execFile(
      runtime.command,
      [BACKUP_SCRIPT, source, target],
      { env: { ...process.env, ...runtime.env }, timeout: BACKUP_TIMEOUT_MS, windowsHide: true },
      (error, _stdout, stderr) => {
        if (error) reject(new Error(String(stderr || '').trim() || error.message));
        else resolve();
      },
    );
  });
}

/**
 * Conta gli utenti di un database (0 se la tabella non c'è ancora), con lo stesso processo
 * Node a parte del backup.
 *
 * @param {string} file
 * @param {{command: string, env: Record<string, string>}} runtime
 * @returns {Promise<number>}
 */
export function countSqliteUsers(file, runtime) {
  return new Promise((resolve, reject) => {
    execFile(
      runtime.command,
      [BACKUP_SCRIPT, '--count-users', file],
      { env: { ...process.env, ...runtime.env }, timeout: BACKUP_TIMEOUT_MS, windowsHide: true },
      (error, stdout, stderr) => {
        const count = Number.parseInt(String(stdout).trim(), 10);
        if (error) reject(new Error(String(stderr || '').trim() || error.message));
        else if (!Number.isInteger(count)) reject(new Error(`Conteggio utenti non valido: ${String(stdout).trim()}`));
        else resolve(count);
      },
    );
  });
}

/**
 * Con CloudCLI installato (c'è ~/.cloudcli/auth.db) chiede se importare login e
 * impostazioni, finché in ~/.codecli manca legacy-import.json: lo stato si scrive
 * solo a importazione riuscita o dopo un "Non importare" esplicito, così una copia
 * fallita richiede di nuovo al prossimo avvio anche se il server ha già creato
 * ~/.codecli. Copia, non sposta: CloudCLI continua a funzionare con i suoi dati.
 * Si copiano solo il database e gli allegati della chat: descrittore degli hook,
 * marker e log del server appartengono al CloudCLI che li ha scritti.
 *
 * Un auth.db di CodeCLI senza utenti (quello vuoto creato dal server) si sostituisce;
 * con utenti già registrati non si chiede nulla e non si tocca niente. Prima di
 * sostituirlo si ferma il server (stopServer): nessuno deve averlo aperto. Il
 * database si prepara in una cartella temporanea accanto e prende il posto di
 * quello vuoto solo a copia riuscita; gli allegati si aggiungono a quelli esistenti.
 *
 * @param {{
 *   dataDir: string,
 *   legacyDir: string,
 *   ask: () => Promise<boolean>,
 *   backupDatabase: (source: string, target: string) => Promise<void>,
 *   countUsers: (file: string) => Promise<number>,
 *   stopServer: () => Promise<void>,
 * }} options
 * @returns {Promise<'done'|'no-legacy'|'in-use'|'imported'|'declined'>}
 */
export async function offerLegacyImport({ dataDir, legacyDir, ask, backupDatabase, countUsers, stopServer }) {
  const stateFile = path.join(dataDir, LEGACY_IMPORT_STATE_FILE);
  if (await exists(stateFile)) return 'done';
  const legacyDatabase = path.join(legacyDir, 'auth.db');
  if (!(await exists(legacyDatabase))) return 'no-legacy';

  const database = path.join(dataDir, 'auth.db');
  const hasUsers = async () => (await exists(database)) && (await countUsers(database)) > 0;
  if (await hasUsers()) return 'in-use';

  if (!(await ask())) {
    await writeState(dataDir, 'declined');
    return 'declined';
  }

  await stopServer();
  // Fermato il server, qualcuno può essersi registrato mentre la domanda era aperta.
  if (await hasUsers()) throw new Error(`${database} ha già degli utenti: non viene sostituito`);

  const staging = `${dataDir}.import-${process.pid}-${Date.now()}`;
  try {
    await fs.mkdir(staging, { recursive: true });
    await backupDatabase(legacyDatabase, path.join(staging, 'auth.db'));
    await fs.mkdir(dataDir, { recursive: true });
    for (const suffix of ['-wal', '-shm', '-journal', '']) {
      await fs.rm(database + suffix, { force: true });
    }
    await fs.rename(path.join(staging, 'auth.db'), database);
    const legacyAssets = path.join(legacyDir, 'assets');
    if (await exists(legacyAssets)) {
      await fs.cp(legacyAssets, path.join(dataDir, 'assets'), { recursive: true, force: false, errorOnExist: false });
    }
    await writeState(dataDir, 'imported');
  } finally {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
  return 'imported';
}

async function writeState(dataDir, decision) {
  await fs.mkdir(dataDir, { recursive: true });
  const content = `${JSON.stringify({ decision, at: new Date().toISOString() }, null, 2)}\n`;
  await fs.writeFile(path.join(dataDir, LEGACY_IMPORT_STATE_FILE), content);
}

/**
 * Le voci di "Avvia con Windows" lasciate dall'app quando si chiamava ancora
 * ai.cloudcli.desktop: solo quelle che avviano questo eseguibile. Quella di un
 * CloudCLI installato a parte resta sua.
 *
 * @param {Array<{name: string, path: string}>|undefined} launchItems
 * @param {string} execPath
 */
export function findLegacyLoginItems(launchItems, execPath) {
  const ownPath = normalizePath(execPath);
  return (launchItems || []).filter((item) => item?.name === LEGACY_LOGIN_ITEM_NAME && normalizePath(item.path) === ownPath);
}
