import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { AppError } from '@/shared/utils.js';
import type { runCommand } from '@/modules/remote-access/index.js';

import type { createTunnelOwner } from './cloudflare-tunnel.owner.js';
import type { createTunnelProcess } from './cloudflare-tunnel.process.js';

/**
 * How far this computer is from being reachable through Cloudflare: the states
 * before `off` are what is still missing, `connecting` is on but not reachable yet.
 */
type CloudflareTunnelStatus = {
  state: 'not-installed' | 'signed-out' | 'no-address' | 'off' | 'connecting' | 'on';
  hostname?: string;
  /** Cloudflare's page where the person signs in and chooses the domain. */
  actionUrl?: string;
  canInstall: boolean;
  isInstalling: boolean;
  hasInstallFailed: boolean;
  /** What cloudflared last complained about, while it is not connected. */
  lastError?: string;
  /** Another CodeCLI server of this computer runs the tunnel: only there can it be changed. */
  isRunElsewhere: boolean;
};

/** What CodeCLI remembers of its own tunnel. */
type TunnelState = {
  hostname?: string;
  tunnelId?: string;
  certPath?: string;
  isEnabled?: boolean;
  /** The person chose another domain than the one their own cloudflared is signed in to. */
  usesOwnSignIn?: boolean;
};

type CloudflareTunnelDependencies = {
  /** CodeCLI's own folder for this: everything it writes is in it. */
  dataDir: string;
  homeDir: string;
  platform: NodeJS.Platform;
  environment: NodeJS.ProcessEnv;
  findCloudflared: () => string | null;
  run: typeof runCommand;
  tunnel: ReturnType<typeof createTunnelProcess>;
  owner: ReturnType<typeof createTunnelOwner>;
  schedule: (run: () => void, ms: number) => unknown;
  /** The address is gone, and with it the access of the phones that used it. */
  onRemoved: () => void;
};

const COMMAND_TIMEOUT_MS = 60_000;
const TAKE_OVER_INTERVAL_MS = 5_000;
const INSTALL_TIMEOUT_MS = 15 * 60_000;
// How long cloudflared waits for the person on Cloudflare's page.
const SIGN_IN_TIMEOUT_MS = 15 * 60_000;
const SIGN_IN_PAGE = /https:\/\/dash\.cloudflare\.com\/argotunnel[^\s"']*/;
const TUNNEL_ID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;
const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

/** Where the cloudflared command is on this computer, or null. Used by the module's composition. */
export function findCloudflaredBinary(): string | null {
  const isWindows = process.platform === 'win32';
  const name = isWindows ? 'cloudflared.exe' : 'cloudflared';
  // An installation just made is not on this process's PATH yet.
  const folders = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    ...(isWindows
      ? [
        ...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean).map((root) => path.join(String(root), 'cloudflared')),
        ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links')] : []),
      ]
      : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']),
  ];
  return folders.filter((folder) => path.isAbsolute(folder)).map((folder) => path.join(folder, name)).find((file) => fs.existsSync(file)) ?? null;
}

/**
 * Sets up a Cloudflare tunnel that belongs to CodeCLI alone. The person's own
 * tunnels, configuration and DNS records are never changed: every command names
 * CodeCLI's configuration, and a name that exists is refused.
 */
export function createCloudflareTunnelService({ dataDir, homeDir, platform, environment, findCloudflared, run, tunnel, owner, schedule, onRemoved }: CloudflareTunnelDependencies) {
  const statePath = path.join(dataDir, 'state.json');
  const configPath = path.join(dataDir, 'config.yml');
  const credentialsPath = path.join(dataDir, 'credentials.json');
  const signInHome = path.join(dataDir, 'login-home');
  const ownCertPath = path.join(signInHome, '.cloudflared', 'cert.pem');
  const userCertPath = path.join(homeDir, '.cloudflared', 'cert.pem');
  // Settings like TUNNEL_FORCE_PROVISIONING_DNS would change what the commands do.
  const cleanEnvironment = Object.fromEntries(Object.entries(environment).filter(([name]) => !name.toUpperCase().startsWith('TUNNEL_')));

  let isInstalling = false;
  let hasInstallFailed = false;
  let signIn: { url: string; startedAt: number } | null = null;
  let tunnelPort: number | null = null;
  let isOwner = false;
  let isClosing = false;
  // One change at a time: two would create two tunnels.
  let queue: Promise<unknown> = Promise.resolve();

  const inTurn = <T>(change: () => Promise<T>): Promise<T> => {
    const result = queue.then(change);
    queue = result.catch(() => undefined);
    return result;
  };
  /** A change of the tunnel or its files, which only the server that runs it may make. */
  const change = <T>(make: () => Promise<T>): Promise<T> => inTurn(async () => {
    isOwner = await owner.claim();
    if (!isOwner) throw new AppError('Another CodeCLI on this computer runs the tunnel.', { code: 'CLOUDFLARE_OTHER_SERVER', statusCode: 409 });
    return make();
  });
  const readState = (): TunnelState => {
    try {
      return JSON.parse(fs.readFileSync(statePath, 'utf8')) as TunnelState;
    } catch {
      return {};
    }
  };
  const writeState = (state: TunnelState): void => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
  };
  const findCert = (state: TunnelState): string | null => {
    if (fs.existsSync(ownCertPath)) return ownCertPath;
    return !state.usesOwnSignIn && fs.existsSync(userCertPath) ? userCertPath : null;
  };
  const requireCloudflared = (): string => {
    const binary = findCloudflared();
    if (!binary) throw new AppError('cloudflared is not installed on this computer.', { code: 'CLOUDFLARE_NOT_INSTALLED', statusCode: 409 });
    return binary;
  };
  const fail = (output: string) => new AppError(output.trim().slice(-500) || 'cloudflared did not answer.', { code: 'CLOUDFLARE_COMMAND_FAILED', statusCode: 502 });

  /** Where the tunnel leads: this server's port for it, which changes at each start. */
  function writeConfig(state: TunnelState): void {
    fs.mkdirSync(dataDir, { recursive: true });
    const lines = state.tunnelId && state.hostname && tunnelPort !== null
      ? [
        `tunnel: ${JSON.stringify(state.tunnelId)}`,
        `credentials-file: ${JSON.stringify(credentialsPath)}`,
        'ingress:',
        `  - hostname: ${JSON.stringify(state.hostname)}`,
        `    service: "http://127.0.0.1:${tunnelPort}"`,
        '  - service: "http_status:404"',
      ]
      : ['no-autoupdate: true'];
    fs.writeFileSync(configPath, `${lines.join('\n')}\n`, { mode: 0o600 });
  }

  const runTunnelCommand = (certPath: string, args: string[]) =>
    run(requireCloudflared(), ['tunnel', '--config', configPath, '--origincert', certPath, ...args], { timeoutMs: COMMAND_TIMEOUT_MS, env: cleanEnvironment });

  async function startTunnel(state: TunnelState): Promise<void> {
    if (isClosing || tunnelPort === null || !state.tunnelId) return;
    writeConfig(state);
    await tunnel.start(requireCloudflared(), ['tunnel', '--no-autoupdate', '--config', configPath, 'run'], cleanEnvironment);
  }

  async function startIfEnabled(): Promise<void> {
    const state = readState();
    if (isClosing || !state.isEnabled || !findCloudflared()) return;
    isOwner = await owner.claim();
    // The other server may be an older one about to end, as after an update.
    if (!isOwner) schedule(() => { void inTurn(startIfEnabled).catch((error: unknown) => console.error('[cloudflare] could not start:', error instanceof Error ? error.message : error)); }, TAKE_OVER_INTERVAL_MS);
    else if (tunnel.getState() === 'stopped') await startTunnel(state);
  }

  async function getStatus(): Promise<CloudflareTunnelStatus> {
    const base = { canInstall: platform === 'win32', isInstalling, hasInstallFailed, isRunElsewhere: false };
    if (!findCloudflared()) return { ...base, state: 'not-installed' };
    const state = readState();
    if (state.hostname) {
      const lastError = tunnel.getLastError();
      const isConnected = tunnel.getState() === 'connected';
      return {
        ...base,
        state: !state.isEnabled ? 'off' : isConnected ? 'on' : 'connecting',
        hostname: state.hostname,
        isRunElsewhere: Boolean(state.isEnabled) && !isOwner,
        ...(state.isEnabled && !isConnected && lastError ? { lastError } : {}),
      };
    }
    if (findCert(state)) {
      signIn = null;
      return { ...base, state: 'no-address' };
    }
    const actionUrl = signIn && Date.now() - signIn.startedAt < SIGN_IN_TIMEOUT_MS ? signIn.url : undefined;
    return { ...base, state: 'signed-out', ...(actionUrl ? { actionUrl } : {}) };
  }

  return {
    getStatus,

    /** Starts installing cloudflared with Windows' own package manager; Windows asks the person to allow it. */
    async install(): Promise<CloudflareTunnelStatus> {
      if (platform !== 'win32') {
        throw new AppError('cloudflared must be installed by hand on this system.', { code: 'CLOUDFLARE_INSTALL_UNSUPPORTED', statusCode: 400 });
      }
      if (!isInstalling && !findCloudflared()) {
        isInstalling = true;
        hasInstallFailed = false;
        void run('winget', [
          'install', '--id', 'Cloudflare.cloudflared', '--exact', '--source', 'winget', '--silent',
          '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity',
        ], { timeoutMs: INSTALL_TIMEOUT_MS })
          .catch((error: unknown) => console.error('[cloudflare] winget failed:', error instanceof Error ? error.message : error))
          .finally(() => {
            isInstalling = false;
            hasInstallFailed = !findCloudflared();
          });
      }
      return getStatus();
    },

    /** Opens Cloudflare's page. The sign-in goes to a home of CodeCLI's own, so the person's stays as it is. */
    signIn: ({ useOtherDomain }: { useOtherDomain: boolean }) => change(async () => {
      const binary = requireCloudflared();
      const state = readState();
      if (state.hostname) throw new AppError('Remove the current address first.', { code: 'CLOUDFLARE_ADDRESS_EXISTS', statusCode: 409 });
      if (useOtherDomain) {
        fs.rmSync(ownCertPath, { force: true });
        writeState({ ...state, usesOwnSignIn: true });
      } else if (findCert(state)) {
        return getStatus();
      }
      fs.mkdirSync(signInHome, { recursive: true });
      const result = await run(binary, ['tunnel', 'login'], {
        timeoutMs: SIGN_IN_TIMEOUT_MS,
        until: SIGN_IN_PAGE,
        env: { ...cleanEnvironment, HOME: signInHome, USERPROFILE: signInHome },
      });
      if (!result.url) throw fail(result.output);
      signIn = { url: result.url, startedAt: Date.now() };
      return getStatus();
    }),

    /** Creates the tunnel and the name that leads to it, then turns it on. Whatever does not work is undone. */
    createAddress: (name: string) => change(async () => {
      const hostname = name.trim().toLowerCase();
      if (!HOSTNAME.test(hostname)) {
        throw new AppError('Write a full name, such as codecli.example.com.', { code: 'CLOUDFLARE_INVALID_NAME', statusCode: 400 });
      }
      const state = readState();
      if (state.hostname) throw new AppError('Remove the current address first.', { code: 'CLOUDFLARE_ADDRESS_EXISTS', statusCode: 409 });
      const certPath = findCert(state);
      if (!certPath) throw new AppError('Sign in to Cloudflare first.', { code: 'CLOUDFLARE_SIGNED_OUT', statusCode: 409 });

      writeConfig({});
      fs.rmSync(credentialsPath, { force: true });
      const created = await runTunnelCommand(certPath, ['create', '--credentials-file', credentialsPath, '--output', 'json', `codecli-${randomBytes(4).toString('hex')}`]);
      const tunnelId = TUNNEL_ID.exec(created.output)?.[0];
      if (created.exitCode !== 0 || !tunnelId) throw fail(created.output);

      const routed = await runTunnelCommand(certPath, ['route', 'dns', tunnelId, hostname]);
      // For a name of another domain, cloudflared appends the one it is signed in to.
      const actual = /Added CNAME (\S+) which will route/.exec(routed.output)?.[1]?.toLowerCase();
      if (routed.exitCode !== 0 || (actual && actual !== hostname)) {
        const undone = await runTunnelCommand(certPath, ['delete', '-f', tunnelId]).catch(() => null);
        if (undone?.exitCode !== 0) console.warn(`[cloudflare] the unused tunnel ${tunnelId} could not be deleted: delete it on Cloudflare's site.`);
        fs.rmSync(credentialsPath, { force: true });
        if (actual && actual !== hostname) {
          throw new AppError(`That domain is not the one you signed in to: Cloudflare made ${actual} instead. Delete that record on Cloudflare's site.`, {
            code: 'CLOUDFLARE_WRONG_DOMAIN', statusCode: 409, params: { created: actual },
          });
        }
        if (/already exists/i.test(routed.output)) {
          throw new AppError('That name is already in use: choose another one.', { code: 'CLOUDFLARE_NAME_TAKEN', statusCode: 409 });
        }
        throw fail(routed.output);
      }

      const next = { ...state, hostname, tunnelId, certPath, isEnabled: true };
      writeState(next);
      await startTunnel(next);
      return getStatus();
    }),

    enable: () => change(async () => {
      const state = readState();
      if (state.hostname) {
        writeState({ ...state, isEnabled: true });
        await startTunnel(state);
      }
      return getStatus();
    }),

    /** Closes the tunnel; the address stays CodeCLI's and works again once enabled. */
    disable: () => change(async () => {
      const state = readState();
      if (state.hostname) writeState({ ...state, isEnabled: false });
      await tunnel.stop();
      return getStatus();
    }),

    /** Deletes CodeCLI's tunnel. The DNS record stays: cloudflared cannot delete it. */
    remove: () => change(async () => {
      const state = readState();
      await tunnel.stop();
      if (state.tunnelId && state.certPath) {
        const deleted = await runTunnelCommand(state.certPath, ['delete', '-f', state.tunnelId]);
        // Already deleted on Cloudflare's site is as good.
        if (deleted.exitCode !== 0 && !/not found/i.test(deleted.output)) {
          writeState({ ...state, isEnabled: false });
          throw fail(deleted.output);
        }
      }
      fs.rmSync(credentialsPath, { force: true });
      writeState(state.usesOwnSignIn ? { usesOwnSignIn: true } : {});
      onRemoved();
      return getStatus();
    }),

    /** Called by the server entrypoint once its port for the tunnel is open. */
    startIfEnabled: (port: number) => inTurn(async () => {
      tunnelPort = port;
      await startIfEnabled();
    }),

    /** Called by the server entrypoint when it closes: the tunnel starts again with the next server. */
    async stop(): Promise<void> {
      isClosing = true;
      await tunnel.stop();
      await owner.release();
    },
  };
}
