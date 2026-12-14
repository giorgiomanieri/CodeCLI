import os from 'node:os';
import path from 'node:path';

/**
 * CodeCLI's own name, data folder, port and environment prefix. CodeCLI started
 * as a fork of CloudCLI and both can run on the same machine: it keeps its data
 * in `~/.codecli` (CloudCLI uses `~/.cloudcli`) and listens on 3011 by default
 * (CloudCLI uses 3001). This module imports only node built-ins, so load-env.ts
 * can use it before `.env` is loaded.
 */
export const APP_NAME = 'CodeCLI';
export const APP_ID = 'codecli';
export const DEFAULT_SERVER_PORT = 3011;

const ENV_PREFIX = 'CODECLI_';
const LEGACY_ENV_PREFIX = 'CLOUDCLI_';

/** `~/.codecli`: database, hook descriptor, server marker, uploads, logs. */
export function appDataDir(homeDirectory: string = os.homedir()): string {
  return path.join(homeDirectory, '.codecli');
}

/** `~/.cloudcli`: CloudCLI's folder, read only to offer an import on first start. */
export function legacyAppDataDir(homeDirectory: string = os.homedir()): string {
  return path.join(homeDirectory, '.cloudcli');
}

/**
 * The setting `CODECLI_<name>`, or `CLOUDCLI_<name>` when only the old name is
 * set. Only for settings a person configures: variables the app sets on the
 * processes it starts use CODECLI_ alone, so they never name CloudCLI's.
 */
export function readAppEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[`${ENV_PREFIX}${name}`] ?? env[`${LEGACY_ENV_PREFIX}${name}`];
}
