// Load environment variables from .env before other imports execute.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { appDataDir, legacyAppDataDir } from './shared/app-identity.js';
import { withUserBinFolders } from './shared/user-bin-path.js';

// This bootstrap cannot import shared/utils.ts: that module reads environment
// defaults during evaluation, before this file has loaded `.env`.
function getBootstrapApplicationRoot(importMetaUrl: string) {
  const moduleDirectory = path.dirname(fileURLToPath(importMetaUrl));
  let serverRoot = moduleDirectory;
  while (path.basename(serverRoot) !== 'server') {
    const parent = path.dirname(serverRoot);
    if (parent === serverRoot) throw new Error('Could not resolve server root');
    serverRoot = parent;
  }
  const parent = path.dirname(serverRoot);
  return path.basename(parent) === 'dist-server' ? path.dirname(parent) : parent;
}

// Resolve the repo/app root via the nearest /server folder so this file keeps finding the
// same top-level .env file from both /server/load-env.ts and /dist-server/server/load-env.js.
const APP_ROOT = getBootstrapApplicationRoot(import.meta.url);

try {
  const envPath = path.join(APP_ROOT, '.env');
  const envFile = fs.readFileSync(envPath, 'utf8');
  envFile.split('\n').forEach(line => {
    const trimmedLine = line.trim();
    if (trimmedLine && !trimmedLine.startsWith('#')) {
      const [key, ...valueParts] = trimmedLine.split('=');
      if (key && valueParts.length > 0 && !process.env[key]) {
        process.env[key] = valueParts.join('=').trim();
      }
    }
  });
} catch (e: any) {
  console.error('No .env file found or error reading it:', e.message);
}

// Every later lookup of a CLI, and the terminals, read it from here.
process.env.PATH = withUserBinFolders(process.env.PATH);

// Keep the default database in a stable user-level location so rebuilding dist-server
// never changes where the backend stores auth.db when DATABASE_PATH is not set explicitly.
const DEFAULT_DATABASE_PATH = path.join(appDataDir(), 'auth.db');

if (!process.env.DATABASE_PATH) {
  process.env.DATABASE_PATH = DEFAULT_DATABASE_PATH;
  // First start of CodeCLI on a machine that has CloudCLI: the desktop app offers
  // the import in a dialog, the plain server only says how to do it.
  if (!fs.existsSync(appDataDir()) && fs.existsSync(path.join(legacyAppDataDir(), 'auth.db'))) {
    console.log(
      `[INFO] Found CloudCLI data in ${legacyAppDataDir()}. CodeCLI keeps its own data in ${appDataDir()}: `
      + `to bring over login and settings, stop CodeCLI and copy ${path.join(legacyAppDataDir(), 'auth.db')} `
      + `to ${DEFAULT_DATABASE_PATH} (copy it, CloudCLI still uses the original).`,
    );
  }
}
