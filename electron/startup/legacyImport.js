import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Cosa si copia da ~/.cloudcli: login e impostazioni (auth.db, con i file del suo
 * journal se ci sono) e gli allegati della chat. Mai il resto: descrittore degli
 * hook, marker e log del server appartengono al CloudCLI che li ha scritti.
 */
export const LEGACY_IMPORT_ITEMS = ['auth.db', 'auth.db-wal', 'auth.db-shm', 'assets'];

const exists = (target) => fs.stat(target).then(() => true, () => false);

/**
 * Al primo avvio di CodeCLI (manca la sua cartella dati) con CloudCLI installato
 * (c'è ~/.cloudcli/auth.db) chiede se importare login e impostazioni. Copia, non
 * sposta: CloudCLI continua a funzionare con i suoi dati. Con o senza importazione
 * crea la cartella di CodeCLI, così la domanda non torna.
 *
 * @param {{dataDir: string, legacyDir: string, ask: () => Promise<boolean>}} options
 * @returns {Promise<'exists'|'no-legacy'|'imported'|'declined'>}
 */
export async function offerLegacyImport({ dataDir, legacyDir, ask }) {
  if (await exists(dataDir)) return 'exists';
  if (!(await exists(path.join(legacyDir, 'auth.db')))) return 'no-legacy';

  const accepted = await ask();
  await fs.mkdir(dataDir, { recursive: true });
  if (!accepted) return 'declined';

  for (const item of LEGACY_IMPORT_ITEMS) {
    const source = path.join(legacyDir, item);
    if (await exists(source)) {
      await fs.cp(source, path.join(dataDir, item), { recursive: true, force: false, errorOnExist: false });
    }
  }
  return 'imported';
}
