import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { AppError } from '@/shared/utils.js';

/**
 * How far this computer is from being reachable through Tailscale:
 * `off` and `on` say whether CodeCLI's address is shared, the states before
 * them what is still missing.
 */
type RemoteAccessState = 'not-installed' | 'signed-out' | 'needs-approval' | 'stopped' | 'off' | 'on';

type RemoteAccessStatus = {
  state: RemoteAccessState;
  /** The fixed address to open on the phone; only while `on`. */
  url?: string;
  /** A Tailscale page the person must visit to go on: the sign-in, or the consent to HTTPS addresses. */
  actionUrl?: string;
  /** Whether `install` can do it here; elsewhere Tailscale is downloaded by hand. */
  canInstall: boolean;
  isInstalling: boolean;
  /** The last installation ended without Tailscale being there. */
  hasInstallFailed: boolean;
};

type CliResult = { exitCode: number | null; output: string; url?: string };

type CliRunOptions = {
  timeoutMs: number;
  /** Ends the wait as soon as the output matches; the process goes on until its timeout. */
  until?: RegExp;
  /** The environment of the process, when it must differ from the server's. */
  env?: NodeJS.ProcessEnv;
};

type RemoteAccessDependencies = {
  /** The port this server listens on. */
  port: number;
  platform: NodeJS.Platform;
  findTailscale: () => string | null;
  run: (command: string, args: string[], options: CliRunOptions) => Promise<CliResult>;
};

const STATUS_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 30_000;
// How long Tailscale waits for the person on one of its pages.
const PERSON_TIMEOUT_MS = 15 * 60_000;
const INSTALL_TIMEOUT_MS = 15 * 60_000;
const TAILSCALE_PAGE = /https:\/\/login\.tailscale\.com\/[^\s"']+/;
const APPROVAL_PAGE = 'https://login.tailscale.com/admin/machines';
/** The HTTPS ports tried in turn, so an address the person already shares is never replaced. */
const HTTPS_PORTS = [443, 8443, 10443];

/** Where the Tailscale command is on this computer, or null when it is not installed. */
export function findTailscaleBinary(): string | null {
  const candidates = process.platform === 'win32'
    ? [process.env.ProgramFiles, process.env.ProgramW6432].filter(Boolean).map((root) => path.join(String(root), 'Tailscale', 'tailscale.exe'))
    : ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale', '/usr/bin/tailscale'];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

/** Runs one command with its output collected. Used by the server entrypoint's service, by the Cloudflare tunnel module and, with a stand-in command, by the tests. */
export function runCommand(command: string, args: string[], { timeoutMs, until, env }: CliRunOptions): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...(env ? { env } : {}) });
    let output = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    timer.unref();
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      const url = until?.exec(output)?.[0];
      if (url) resolve({ exitCode: null, output, url });
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, output });
    });
  });
}

function parseJson(output: string): Record<string, any> {
  try {
    // A warning may come before the JSON.
    return JSON.parse(output.slice(output.indexOf('{'))) as Record<string, any>;
  } catch {
    return {};
  }
}

/**
 * Shares this server on the person's own Tailscale network, by driving the
 * Tailscale command. Nothing is kept here: Tailscale itself remembers what is
 * shared, across restarts of the computer too.
 */
export function createRemoteAccessService({ port, platform, findTailscale, run }: RemoteAccessDependencies) {
  const target = `http://127.0.0.1:${port}`;
  let isInstalling = false;
  let hasInstallFailed = false;
  // The consent page `serve` asked for, until the address is shared.
  let consentUrl: string | undefined;

  const requireTailscale = (): string => {
    const binary = findTailscale();
    if (!binary) throw new AppError('Tailscale is not installed on this computer.', { code: 'TAILSCALE_NOT_INSTALLED', statusCode: 409 });
    return binary;
  };
  const fail = (result: CliResult) => new AppError(
    result.output.trim().slice(-500) || 'Tailscale did not answer.',
    { code: 'TAILSCALE_COMMAND_FAILED', statusCode: 502 },
  );

  /** The shared addresses, as `port -> what it leads to`. */
  async function readShares(binary: string): Promise<Map<number, string>> {
    const config = parseJson((await run(binary, ['serve', 'status', '--json'], { timeoutMs: STATUS_TIMEOUT_MS })).output);
    const shares = new Map<number, string>();
    for (const taken of Object.keys(config.TCP ?? {})) shares.set(Number(taken), '');
    for (const [host, site] of Object.entries<any>(config.Web ?? {})) {
      shares.set(Number(host.slice(host.lastIndexOf(':') + 1)), String(site?.Handlers?.['/']?.Proxy ?? ''));
    }
    return shares;
  }

  const findOwnPort = (shares: Map<number, string>) => [...shares].find(([, proxy]) => proxy === target)?.[0];

  async function getStatus(): Promise<RemoteAccessStatus> {
    const base = { canInstall: platform === 'win32', isInstalling, hasInstallFailed };
    const binary = findTailscale();
    if (!binary) return { ...base, state: 'not-installed' };

    const status = parseJson((await run(binary, ['status', '--json', '--peers=false'], { timeoutMs: STATUS_TIMEOUT_MS })).output);
    switch (status.BackendState) {
      case 'Running':
        break;
      case 'Stopped':
        return { ...base, state: 'stopped' };
      case 'NeedsMachineAuth':
        return { ...base, state: 'needs-approval', actionUrl: APPROVAL_PAGE };
      default:
        return { ...base, state: 'signed-out', ...(status.AuthURL ? { actionUrl: String(status.AuthURL) } : {}) };
    }

    const ownPort = findOwnPort(await readShares(binary));
    const host = String(status.Self?.DNSName ?? '').replace(/\.$/, '');
    if (ownPort === undefined || !host) return { ...base, state: 'off', ...(consentUrl ? { actionUrl: consentUrl } : {}) };
    consentUrl = undefined;
    return { ...base, state: 'on', url: `https://${host}${ownPort === 443 ? '' : `:${ownPort}`}` };
  }

  return {
    getStatus,

    /** Starts installing Tailscale with Windows' own package manager; Windows asks the person to allow it. */
    async install(): Promise<RemoteAccessStatus> {
      if (platform !== 'win32') {
        throw new AppError('Tailscale must be installed by hand on this system.', { code: 'TAILSCALE_INSTALL_UNSUPPORTED', statusCode: 400 });
      }
      if (!isInstalling && !findTailscale()) {
        isInstalling = true;
        hasInstallFailed = false;
        void run('winget', [
          'install', '--id', 'Tailscale.Tailscale', '--exact', '--source', 'winget', '--silent',
          '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity',
        ], { timeoutMs: INSTALL_TIMEOUT_MS })
          .catch((error: unknown) => console.error('[remote-access] winget failed:', error instanceof Error ? error.message : error))
          .finally(() => {
            isInstalling = false;
            hasInstallFailed = !findTailscale();
          });
      }
      return getStatus();
    },

    /** Connects this computer to the person's Tailscale network: the answer names the sign-in page, when one is needed. */
    async connect(): Promise<RemoteAccessStatus> {
      const binary = requireTailscale();
      const { state } = await getStatus();
      if (state !== 'signed-out' && state !== 'stopped') return getStatus();
      const result = await run(binary, [state === 'stopped' ? 'up' : 'login'], { timeoutMs: PERSON_TIMEOUT_MS, until: TAILSCALE_PAGE });
      if (!result.url && result.exitCode !== 0) throw fail(result);
      const status = await getStatus();
      return result.url && status.state === 'signed-out' ? { ...status, actionUrl: result.url } : status;
    },

    /** Shares this server on an HTTPS address of the network, for the person's own devices only. */
    async enable(): Promise<RemoteAccessStatus> {
      const binary = requireTailscale();
      const status = await getStatus();
      if (status.state !== 'off') return status;
      const shares = await readShares(binary);
      const httpsPort = HTTPS_PORTS.find((candidate) => !shares.has(candidate));
      if (!httpsPort) throw new AppError('Every address Tailscale can share is already in use.', { code: 'TAILSCALE_NO_FREE_PORT', statusCode: 409 });

      const result = await run(binary, ['serve', '--bg', '--yes', `--https=${httpsPort}`, target], { timeoutMs: PERSON_TIMEOUT_MS, until: TAILSCALE_PAGE });
      // Once the person agreed on that page, the command still waiting shares the address by itself.
      consentUrl = result.url;
      if (!result.url && result.exitCode !== 0) throw fail(result);
      return getStatus();
    },

    /** Stops sharing this server, and nothing else the person shares. */
    async disable(): Promise<RemoteAccessStatus> {
      const binary = requireTailscale();
      const ownPort = findOwnPort(await readShares(binary));
      if (ownPort !== undefined) {
        const result = await run(binary, ['serve', '--yes', `--https=${ownPort}`, 'off'], { timeoutMs: COMMAND_TIMEOUT_MS });
        if (result.exitCode !== 0) throw fail(result);
      }
      return getStatus();
    },
  };
}
