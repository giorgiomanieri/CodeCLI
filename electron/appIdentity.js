import os from 'node:os';
import path from 'node:path';

/**
 * Nome, cartella dati, porta e prefisso delle variabili d'ambiente di CodeCLI.
 * CodeCLI nasce da CloudCLI e i due possono stare sullo stesso PC: CodeCLI tiene
 * i suoi dati in ~/.codecli (CloudCLI usa ~/.cloudcli) e ascolta sulla 3011
 * (CloudCLI sulla 3001). Lo stesso vale lato server: server/shared/app-identity.ts.
 */
export const APP_NAME = 'CodeCLI';
export const APP_USER_MODEL_ID = 'com.codecli.desktop';
export const DEFAULT_PORT = 3011;

export function appDataDir(homeDirectory = os.homedir()) {
  return path.join(homeDirectory, '.codecli');
}

/** La cartella di CloudCLI: letta solo per proporre l'importazione al primo avvio. */
export function legacyAppDataDir(homeDirectory = os.homedir()) {
  return path.join(homeDirectory, '.cloudcli');
}

/** I nomi da cercare per un'impostazione: prima CODECLI_<nome>, poi CLOUDCLI_<nome> come ripiego. */
export function appEnvKeys(name) {
  return [`CODECLI_${name}`, `CLOUDCLI_${name}`];
}

/** Il valore di CODECLI_<nome>, oppure di CLOUDCLI_<nome> se c'è solo il vecchio nome. */
export function readAppEnv(name, env = process.env) {
  for (const key of appEnvKeys(name)) {
    if (env[key] !== undefined) return env[key];
  }
  return undefined;
}
