import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runCommand } from '@/modules/remote-access/index.js';
import { appDataDir } from '@/shared/app-identity.js';

import { createTunnelOwner } from './cloudflare-tunnel.owner.js';
import { createTunnelProcess } from './cloudflare-tunnel.process.js';
import { createCloudflareTunnelRouter } from './cloudflare-tunnel.routes.js';
import { createCloudflareTunnelService, findCloudflaredBinary } from './cloudflare-tunnel.service.js';

/** The command line of a running process, or an empty text. */
function readCommandLine(pid: number): Promise<string> {
  const [command, args] = process.platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]] as const
    : ['ps', ['-p', String(pid), '-o', 'args=']] as const;
  return new Promise((resolve) => {
    execFile(command, [...args], { windowsHide: true, timeout: 10_000 }, (error, stdout) => resolve(error ? '' : stdout));
  });
}

/** Used by the server entrypoint: the Cloudflare tunnel with its real files, commands and process. */
export function createCloudflareTunnelModule({ onRemoved }: { onRemoved: () => void }) {
  const dataDir = path.join(appDataDir(), 'cloudflare');
  const pidPath = path.join(dataDir, 'tunnel.pid');
  const schedule = (run: () => void, ms: number) => {
    const timer = setTimeout(run, ms);
    timer.unref();
    return () => clearTimeout(timer);
  };
  const tunnel = createTunnelProcess({
    spawn: (command, args, env) => spawn(command, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }),
    schedule,
    readPid: () => {
      try {
        const pid = Number.parseInt(fs.readFileSync(pidPath, 'utf8'), 10);
        return Number.isInteger(pid) && pid > 0 ? pid : null;
      } catch {
        return null;
      }
    },
    savePid: (pid) => {
      if (pid === null) fs.rmSync(pidPath, { force: true });
      else fs.writeFileSync(pidPath, String(pid));
    },
    isOwnProcess: async (pid) => (await readCommandLine(pid)).includes(path.join(dataDir, 'config.yml')),
    killPid: (pid) => {
      try {
        process.kill(pid);
      } catch {
        // It ended meanwhile.
      }
    },
  });
  const service = createCloudflareTunnelService({
    dataDir,
    homeDir: os.homedir(),
    platform: process.platform,
    environment: process.env,
    findCloudflared: findCloudflaredBinary,
    run: runCommand,
    tunnel,
    owner: createTunnelOwner(dataDir),
    schedule,
    onRemoved,
  });
  return { service, router: createCloudflareTunnelRouter(service) };
}
