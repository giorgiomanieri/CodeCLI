// Copia coerente di un database SQLite con l'API di backup, anche mentre un altro
// processo (CloudCLI acceso) lo sta usando. Gira con il Node del server, per cui è
// compilato better-sqlite3.
// Uso: backup-sqlite.mjs <origine> <destinazione>
//      backup-sqlite.mjs --count-users <database>   (stampa quanti utenti ha, 0 senza tabella)
import Database from 'better-sqlite3';

const args = process.argv.slice(2);
if (args[0] === '--count-users') {
  const db = new Database(args[1], { fileMustExist: true, readonly: true });
  try {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").get();
    process.stdout.write(String(table ? db.prepare('SELECT COUNT(*) AS count FROM users').get().count : 0));
  } finally {
    db.close();
  }
} else {
  const [source, target] = args;
  const db = new Database(source, { fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
}
