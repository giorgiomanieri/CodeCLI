import os from 'node:os';
import path from 'node:path';

type PathOptions = { platform?: NodeJS.Platform; home?: string; env?: NodeJS.ProcessEnv };

/**
 * The server's PATH with the folders the installers of Claude Code and Codex use added at its end.
 * They are often missing from it: the native installer of Claude does not touch the PATH of Windows,
 * and an app opened from the desktop does not read the shell's profile. Folders that do not exist yet
 * are added too, so a CLI installed later is found without a restart. Used by load-env.
 */
export function withUserBinFolders(current: string | undefined, { platform = process.platform, home = os.homedir(), env = process.env }: PathOptions = {}): string {
  const windows = platform === 'win32';
  const { join, normalize, delimiter } = windows ? path.win32 : path.posix;
  const folders = windows
    ? [
      join(home, '.local', 'bin'),
      join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'npm'),
      join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links'),
    ]
    : [join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  const key = (folder: string) => {
    const plain = normalize(folder).replace(/[\\/]+$/, '');
    return windows ? plain.toLowerCase() : plain;
  };
  const present = (current ?? '').split(delimiter).filter(Boolean);
  const known = new Set(present.map(key));
  return [...present, ...folders.filter((folder) => !known.has(key(folder)))].join(delimiter);
}
