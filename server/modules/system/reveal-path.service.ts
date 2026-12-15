import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { projectsDb } from '@/modules/database/index.js';
import { AppError } from '@/shared/utils.js';

/** The file manager's command for one existing path. A file is selected in its folder, never opened. */
export function buildRevealCommand(target: string, isFolder: boolean, platform: NodeJS.Platform): { command: string; args: string[] } {
  // Explorer reads its own command line: the quotes go around the path alone, after the switch.
  if (platform === 'win32') return { command: 'explorer.exe', args: [isFolder ? `"${target}"` : `/select,"${target}"`] };
  if (platform === 'darwin') return { command: 'open', args: isFolder ? [target] : ['-R', target] };
  return { command: 'xdg-open', args: [isFolder ? target : path.dirname(target)] };
}

const openFileManager = ({ command, args }: { command: string; args: string[] }) => new Promise<void>((resolve, reject) => {
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
  child.once('error', reject);
  child.once('spawn', () => {
    child.unref();
    resolve();
  });
});

/**
 * Shows a path written in the chat in this computer's file manager and returns
 * it in full. A relative one starts from the project's folder. The desktop app
 * passes `isOpenedByCaller`: a window it opens itself comes to the front, one
 * of this background server may not. Used by the system routes.
 */
export async function revealPath(
  input: { path: string; projectId: string; isOpenedByCaller?: boolean },
  open: (command: { command: string; args: string[] }) => Promise<void> = openFileManager,
): Promise<string> {
  const requested = input.path.trim().replace(/^~(?=[\\/]|$)/, os.homedir());
  const root = input.projectId ? projectsDb.getProjectById(input.projectId)?.project_path : undefined;
  // A network share would be sent this account's credentials, and the path may be the model's.
  const isNetworkPath = /^[\\/]{2}/.test(requested);
  const target = requested && !isNetworkPath && (path.isAbsolute(requested) || root) ? path.resolve(root ?? '', requested) : null;
  const stats = target ? await fs.stat(target).catch(() => null) : null;
  if (!target || !stats) {
    throw new AppError('This path does not exist on this computer.', { code: 'PATH_NOT_FOUND', statusCode: 404 });
  }
  if (!input.isOpenedByCaller) await open(buildRevealCommand(target, stats.isDirectory(), process.platform));
  return target;
}
