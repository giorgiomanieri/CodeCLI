// Copia coerente di un database SQLite con l'API di backup, anche mentre un altro
// processo (CloudCLI acceso) lo sta usando. Gira con il Node del server, per cui è
// compilato better-sqlite3. Uso: backup-sqlite.mjs <origine> <destinazione>
import Database from 'better-sqlite3';

const [source, target] = process.argv.slice(2);
const db = new Database(source, { fileMustExist: true });
try {
  await db.backup(target);
} finally {
  db.close();
}
