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
 * Al primo avvio di CodeCLI (manca la sua cartella dati) con CloudCLI installato
 * (c'è ~/.cloudcli/auth.db) chiede se importare login e impostazioni. Copia, non
 * sposta: CloudCLI continua a funzionare con i suoi dati. Si copiano solo il
 * database e gli allegati della chat: descrittore degli hook, marker e log del
 * server appartengono al CloudCLI che li ha scritti.
 *
 * La copia si prepara in una cartella temporanea accanto e diventa ~/.codecli solo
 * a copia riuscita: se fallisce ~/.codecli non esiste e la domanda torna al
 * prossimo avvio. Rifiutata l'importazione si crea ~/.codecli vuota, così la
 * domanda non torna.
 *
 * @param {{
 *   dataDir: string,
 *   legacyDir: string,
 *   ask: () => Promise<boolean>,
 *   backupDatabase: (source: string, target: string) => Promise<void>,
 * }} options
 * @returns {Promise<'exists'|'no-legacy'|'imported'|'declined'>}
 */
export async function offerLegacyImport({ dataDir, legacyDir, ask, backupDatabase }) {
  if (await exists(dataDir)) return 'exists';
  const legacyDatabase = path.join(legacyDir, 'auth.db');
  if (!(await exists(legacyDatabase))) return 'no-legacy';

  if (!(await ask())) {
    await fs.mkdir(dataDir, { recursive: true });
    return 'declined';
  }

  const staging = `${dataDir}.import-${process.pid}-${Date.now()}`;
  try {
    await fs.mkdir(staging, { recursive: true });
    await backupDatabase(legacyDatabase, path.join(staging, 'auth.db'));
    const legacyAssets = path.join(legacyDir, 'assets');
    if (await exists(legacyAssets)) {
      await fs.cp(legacyAssets, path.join(staging, 'assets'), { recursive: true });
    }
    await fs.rename(staging, dataDir);
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  return 'imported';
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
