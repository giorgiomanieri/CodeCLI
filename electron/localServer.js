import { execFile, spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import { appDataDir, appEnvKeys, DEFAULT_PORT } from './appIdentity.js';
import { t } from './i18n.js';

const HOST = '127.0.0.1';
const DISPLAY_HOST = 'localhost';
const HEALTH_TIMEOUT_MS = 1000;
// Pauses between /health retries before a server of ours counts as unhealthy (about 6 s with
// the request timeouts): one slow answer while it is busy must not orphan it.
const HEALTH_RETRY_DELAYS_MS = [250, 500, 1000, 2000];
const SERVER_START_TIMEOUT_MS = 30000;
const MAX_STARTUP_LOG_LINES = 300;
const APP_DATA_DIR = appDataDir();
const SERVER_MARKER_PATH = path.join(APP_DATA_DIR, 'local-server.json');
const OWNED_SERVER_PATH = path.join(APP_DATA_DIR, 'desktop-owned-server.json');
// The server writes its output here, never into pipes: a pipe closes with the app (quit with the
// server kept on, or a crash) and the next log line would end the server and every terminal.
const SERVER_LOG_PATH = path.join(APP_DATA_DIR, 'desktop-server.log');
const LOG_FOLLOW_INTERVAL_MS = 250;
const LOG_READ_MAX_BYTES = 1024 * 1024;
const CONNECT_TIMEOUT_MS = 2000;
const BIND_HOST = '0.0.0.0';
const STOP_TIMEOUT_MS = 3000;
// CODECLI_* first, CLOUDCLI_* as a fallback for the old names.
const LOCAL_SERVER_URL_ENV_KEYS = [
  ...appEnvKeys('DESKTOP_LOCAL_SERVER_URL'),
  ...appEnvKeys('LOCAL_SERVER_URL'),
  'ELECTRON_LOCAL_SERVER_URL',
];
const LOCAL_SERVER_PORT_ENV_KEYS = [
  ...appEnvKeys('DESKTOP_LOCAL_SERVER_PORT'),
  ...appEnvKeys('SERVER_PORT'),
  'SERVER_PORT',
  'PORT',
];

function requestJson(url, timeoutMs = HEALTH_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';

      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        try {
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            json: JSON.parse(body),
          });
        } catch {
          resolve({ ok: false, json: null });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, json: null });
    });
    req.on('error', () => resolve({ ok: false, json: null }));
  });
}

/** Whether a CodeCLI server answers at `baseUrl`. Also used by duplicateServers.js before it stops one. */
export async function isCodeCliServer(baseUrl, request = requestJson) {
  const response = await request(`${baseUrl}/health`);
  return response.ok
    && response.json?.status === 'ok'
    && typeof response.json?.installMode === 'string'
    // A CloudCLI server answers the same /health without this: never adopt it.
    && response.json?.app === 'codecli';
}

function isPortAvailable(port, host = HOST) {
  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();

    server.once('error', reject);
    server.once('listening', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : DEFAULT_PORT;
      server.close(() => resolve(port));
    });
    server.listen(0, HOST);
  });
}

async function chooseServerPort(host, probe = isPortAvailable, freePort = getFreePort) {
  if (await probe(DEFAULT_PORT, host)) {
    return DEFAULT_PORT;
  }

  return freePort();
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function killPid(pid, signal = 'SIGTERM') {
  process.kill(pid, signal);
}

function execFileText(command, args, timeoutMs = 5000) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      resolve(error ? null : String(stdout));
    });
  });
}

/**
 * What the OS says about a process: when it started (ms since epoch) and its command line.
 * Null when it cannot be read (no such process, no permission, tool missing).
 */
async function getProcessIdentity(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === 'win32') {
    const script = `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; `
      + 'if ($p) { ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds(); $p.CommandLine }';
    const out = await execFileText('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    if (!out) return null;
    const [first, ...rest] = out.split(/\r?\n/);
    const startTime = Number(first.trim());
    if (!Number.isFinite(startTime)) return null;
    return { startTime, commandLine: rest.join('\n').trim() };
  }
  const out = await execFileText('ps', ['-o', 'lstart=', '-o', 'args=', '-p', String(pid)]);
  const line = out?.trim();
  if (!line) return null;
  // lstart is a fixed 24-character date ("Mon Dec 14 10:00:00 2026").
  const startTime = Date.parse(line.slice(0, 24));
  if (!Number.isFinite(startTime)) return null;
  return { startTime, commandLine: line.slice(24).trim() };
}

/** Whether something accepts a TCP connection on host:port. */
function canConnect(host, port, timeoutMs = CONNECT_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getDesktopPath() {
  const currentPath = process.env.PATH || '';
  const commonPaths = process.platform === 'win32'
    ? []
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];

  return [...commonPaths, currentPath].filter(Boolean).join(path.delimiter);
}

function getNodeRuntime(usePackagedElectronRuntime) {
  if (process.env.ELECTRON_NODE_PATH) {
    return { command: process.env.ELECTRON_NODE_PATH, env: {}, label: 'ELECTRON_NODE_PATH' };
  }

  if (usePackagedElectronRuntime && process.versions.electron) {
    return {
      command: process.execPath,
      env: { ELECTRON_RUN_AS_NODE: '1' },
      label: `Electron ${process.versions.electron} Node ${process.versions.node}`,
    };
  }

  if (process.env.npm_node_execpath) {
    return { command: process.env.npm_node_execpath, env: {}, label: 'npm_node_execpath' };
  }

  return { command: 'node', env: {}, label: 'PATH node' };
}

function stripTrailingSlash(value) {
  return value.endsWith('/') ? value.slice(0, -1) : value;
}

function addCandidateUrl(urls, rawUrl) {
  if (!rawUrl) return;
  try {
    const parsed = new URL(String(rawUrl));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    parsed.hash = '';
    parsed.search = '';
    const normalized = stripTrailingSlash(parsed.toString());
    if (!urls.includes(normalized)) urls.push(normalized);
  } catch {
    // Ignore invalid user-provided discovery values.
  }
}

function addCandidatePort(urls, rawPort) {
  const port = Number.parseInt(String(rawPort || ''), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return;
  addCandidateUrl(urls, `http://${HOST}:${port}`);
}

function getPortFromUrl(baseUrl) {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.port) return Number.parseInt(parsed.port, 10);
    return parsed.protocol === 'https:' ? 443 : 80;
  } catch {
    return null;
  }
}

function getDisplayUrl(baseUrl) {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.hostname === HOST) {
      parsed.hostname = DISPLAY_HOST;
    }
    return stripTrailingSlash(parsed.toString());
  } catch {
    return baseUrl;
  }
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function getServerCwd(appRoot, serverEntry) {
  const normalizedEntry = path.resolve(serverEntry);
  const bundledEntry = path.resolve(appRoot, 'dist-server', 'server', 'index.js');
  if (normalizedEntry === bundledEntry) {
    return appRoot;
  }

  // Installed server entries are laid out as <root>/dist-server/server/index.js.
  return path.resolve(path.dirname(normalizedEntry), '..', '..');
}

async function readServerMarkerUrl(markerPath) {
  try {
    const raw = await fs.readFile(markerPath, 'utf8');
    const marker = JSON.parse(raw);
    return marker.url || (marker.port ? `http://${marker.host || HOST}:${marker.port}` : null);
  } catch {
    return null;
  }
}

async function getExistingServerCandidateUrls(defaultUrl, markerPath) {
  const urls = [];

  for (const key of LOCAL_SERVER_URL_ENV_KEYS) {
    addCandidateUrl(urls, process.env[key]);
  }

  addCandidateUrl(urls, await readServerMarkerUrl(markerPath));

  for (const key of LOCAL_SERVER_PORT_ENV_KEYS) {
    addCandidatePort(urls, process.env[key]);
  }

  addCandidateUrl(urls, defaultUrl);
  return urls;
}

async function waitForCodeCliServer(baseUrl, timeoutMs, request, hasGivenUp = () => false) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (await isCodeCliServer(baseUrl, request)) {
      return true;
    }
    if (hasGivenUp()) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  return false;
}

export class LocalServerController {
  constructor({
    appRoot,
    settingsPath,
    isPackaged = false,
    appVersion,
    onChange,
    serverMarkerPath = SERVER_MARKER_PATH,
    ownedServerPath = OWNED_SERVER_PATH,
    serverLogPath = SERVER_LOG_PATH,
    deps = {},
  }) {
    this.appRoot = appRoot;
    this.settingsPath = settingsPath;
    this.isPackaged = isPackaged;
    this.appVersion = appVersion;
    this.onChange = onChange;
    this.localServerUrl = null;
    this.localServerPort = null;
    this.ownedServerProcess = null;
    // True once the app started (or adopted) the server in use; stays true if the process dies,
    // so the supervisor can still restart it.
    this.ownsServer = false;
    // Pid of a server started by a previous app run and adopted via the ownership file.
    this.adoptedPid = null;
    // Its ownership record: the identity checked before any kill.
    this.adoptedRecord = null;
    this.serverMarkerPath = serverMarkerPath;
    this.ownedServerPath = ownedServerPath;
    this.serverLogPath = serverLogPath;
    // Reads what the server appends to its log file into the startup logs.
    this.logFollower = null;
    this.deps = {
      requestJson,
      spawnServer: spawn,
      isPidAlive,
      getProcessIdentity,
      canConnect,
      killPid,
      isPortAvailable,
      getFreePort,
      healthRetryDelaysMs: HEALTH_RETRY_DELAYS_MS,
      ...deps,
    };
    // The start or restart under way: a second caller (tray click, "Riavvia server") waits for
    // it instead of launching another server on the same database.
    this.inFlight = null;
    this.startupLogs = [];
    this.desktopSettings = { keepLocalServerRunning: false };
  }

  getSettings() {
    return this.desktopSettings;
  }

  getLocalServerUrl() {
    return this.localServerUrl;
  }

  getHealthCheckUrl() {
    if (!this.localServerPort) return this.localServerUrl;
    return `http://${HOST}:${this.localServerPort}`;
  }

  appendStartupLog(line) {
    const text = String(line || '').trimEnd();
    if (!text) return;
    const timestamp = new Date().toLocaleTimeString();
    this.startupLogs.push(`[${timestamp}] ${text}`);
    if (this.startupLogs.length > MAX_STARTUP_LOG_LINES) {
      this.startupLogs.splice(0, this.startupLogs.length - MAX_STARTUP_LOG_LINES);
    }
    this.onChange?.();
  }

  getStartupLogs() {
    return [...this.startupLogs];
  }

  getPendingTarget() {
    return {
      kind: 'local',
      name: 'Local CodeCLI',
      url: this.localServerUrl || `http://${DISPLAY_HOST}:${this.localServerPort || DEFAULT_PORT}`,
    };
  }

  getLanAddress() {
    const interfaces = os.networkInterfaces();
    for (const entries of Object.values(interfaces)) {
      for (const entry of entries || []) {
        // Tailscale's own range (100.64.0.0/10) is not the home network.
        const isTailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(entry.address);
        if (entry.family === 'IPv4' && !entry.internal && !isTailscale) {
          return entry.address;
        }
      }
    }
    return null;
  }

  getShareableWebUrl() {
    if (!this.localServerUrl || !this.localServerPort) return null;
    const lanAddress = this.getLanAddress();
    if (lanAddress) {
      return `http://${lanAddress}:${this.localServerPort}`;
    }
    return this.getLocalServerUrl();
  }

  getServerBindHost() {
    return BIND_HOST;
  }

  async loadDesktopSettings() {
    try {
      const raw = await fs.readFile(this.settingsPath, 'utf8');
      const stored = JSON.parse(raw);
      this.desktopSettings = { keepLocalServerRunning: Boolean(stored.keepLocalServerRunning) };
    } catch {
      this.desktopSettings = { keepLocalServerRunning: false };
    }
  }

  async saveDesktopSettings(nextSettings = this.desktopSettings) {
    this.desktopSettings = { keepLocalServerRunning: Boolean(nextSettings.keepLocalServerRunning) };
    await fs.mkdir(path.dirname(this.settingsPath), { recursive: true });
    await fs.writeFile(this.settingsPath, JSON.stringify(this.desktopSettings, null, 2), 'utf8');
    this.onChange?.();
  }

  async updateDesktopSetting(key, value) {
    if (!Object.prototype.hasOwnProperty.call(this.desktopSettings, key)) {
      throw new Error(`Unknown desktop setting: ${key}`);
    }

    await this.saveDesktopSettings({ ...this.desktopSettings, [key]: Boolean(value) });

    return { desktopSettings: this.desktopSettings };
  }

  /**
   * The server built in the app folder (dist-server). Nothing is ever downloaded:
   * the only published server bundles are CloudCLI's.
   */
  async resolveServerEntry() {
    if (process.env.CODECLI_SERVER_ENTRY) {
      return process.env.CODECLI_SERVER_ENTRY;
    }

    const bundledEntry = path.join(this.appRoot, 'dist-server', 'server', 'index.js');
    if (await pathExists(bundledEntry)) {
      return bundledEntry;
    }
    throw new Error(t('serverNotBuilt', { entry: bundledEntry }));
  }

  startBundledServer(port, serverEntry) {
    const bindHost = this.getServerBindHost();
    const runtime = getNodeRuntime(this.isPackaged);
    const serverCwd = getServerCwd(this.appRoot, serverEntry);

    const command = `${runtime.command} ${serverEntry}`;
    this.appendStartupLog(`$ ${command}`);
    this.appendStartupLog(`runtime: ${runtime.label}`);
    this.appendStartupLog(`cwd: ${serverCwd}`);
    this.appendStartupLog(`HOST=${bindHost} SERVER_PORT=${port}`);

    this.ownsServer = true;
    this.stopFollowingServerLog();
    // Output to a file the child holds itself: it outlives the app (see SERVER_LOG_PATH).
    let logFd = null;
    try {
      fsSync.mkdirSync(path.dirname(this.serverLogPath), { recursive: true });
      logFd = fsSync.openSync(this.serverLogPath, 'w');
    } catch (error) {
      this.appendStartupLog(`cannot open the server log ${this.serverLogPath}: ${error.message}`);
    }
    this.ownedServerProcess = this.deps.spawnServer(runtime.command, [serverEntry], {
      cwd: serverCwd,
      detached: true,
      env: {
        ...process.env,
        ...runtime.env,
        HOST: bindHost,
        SERVER_PORT: String(port),
        PATH: getDesktopPath(),
      },
      stdio: ['ignore', logFd ?? 'ignore', logFd ?? 'ignore'],
      windowsHide: true,
    });

    const child = this.ownedServerProcess;
    if (logFd !== null) {
      try {
        fsSync.closeSync(logFd);
      } catch {
        // The child has its own copy.
      }
      this.followServerLog(0);
    }

    child.once('error', (error) => {
      this.appendStartupLog(`failed to start process: ${error.message}`);
      if (this.ownedServerProcess === child) this.ownedServerProcess = null;
    });

    child.once('exit', (code, signal) => {
      void this.readServerLog();
      this.appendStartupLog(`process exited with code ${code ?? 'null'} and signal ${signal ?? 'null'}`);
      if (this.ownedServerProcess === child) {
        console.error(`CodeCLI desktop server exited with code ${code ?? 'null'} and signal ${signal ?? 'null'}`);
        this.ownedServerProcess = null;
      }
    });

    return child;
  }

  /** The server agents may be at work on: the one in use or, before the start, the one a previous run left on. */
  async getRunningServerUrl() {
    if (this.localServerUrl) return this.localServerUrl;
    const record = await this.readOwnedRecord();
    return record ? `http://${HOST}:${record.port}` : null;
  }

  async readOwnedRecord() {
    try {
      const record = JSON.parse(await fs.readFile(this.ownedServerPath, 'utf8'));
      if (Number.isInteger(record?.pid) && Number.isInteger(record?.port)) return record;
    } catch {
      // Missing or unreadable ownership file: no owned server.
    }
    return null;
  }

  /**
   * Records the server for the next run, with what identifies the process beyond its pid (which
   * the OS reuses): its start time and a marker of its command line.
   */
  async writeOwnedRecord(pid, port, marker) {
    if (!Number.isInteger(pid)) return;
    let identity = await this.deps.getProcessIdentity(pid);
    if (!identity) {
      await sleep(300);
      identity = await this.deps.getProcessIdentity(pid);
    }
    await fs.mkdir(path.dirname(this.ownedServerPath), { recursive: true });
    await fs.writeFile(
      this.ownedServerPath,
      JSON.stringify({
        pid,
        port,
        startedAt: new Date().toISOString(),
        processStart: identity?.startTime ?? null,
        marker,
      }, null, 2),
      'utf8',
    );
  }

  /**
   * What the live pid of an ownership record is: 'ours' when its command line carries the server
   * marker (the record's, or for a record of the previous version without one, the entry this app
   * starts) or, when the OS cannot say, when its port answers with this app's /health; 'foreign'
   * only when its command line is readable and lacks the marker; 'unknown' otherwise. A start time
   * that differs does not make a process running our server foreign: it may hold the database.
   */
  async classifyRecordedProcess(record) {
    let identity = null;
    try {
      identity = await this.deps.getProcessIdentity(record.pid);
    } catch {
      identity = null;
    }
    if (identity && typeof identity.commandLine === 'string') {
      const marker = typeof record.marker === 'string' && record.marker ? record.marker : this.expectedServerMarker();
      const normalize = (text) => text.replace(/\\/g, '/').toLowerCase();
      return normalize(identity.commandLine).includes(normalize(marker)) ? 'ours' : 'foreign';
    }
    return (await isCodeCliServer(`http://${HOST}:${record.port}`, this.deps.requestJson)) ? 'ours' : 'unknown';
  }

  /** The command-line marker of the server this app starts, without installing anything. */
  expectedServerMarker() {
    if (process.env.CODECLI_SERVER_ENTRY) return process.env.CODECLI_SERVER_ENTRY;
    return path.join('server', 'index.js');
  }

  /** Copies new lines of the server log file into the startup logs, from `offset` on. */
  followServerLog(offset = 0) {
    this.stopFollowingServerLog();
    const follower = { offset, partial: '', reading: false, timer: null };
    follower.timer = setInterval(() => void this.readServerLog(follower), LOG_FOLLOW_INTERVAL_MS);
    follower.timer.unref?.();
    this.logFollower = follower;
  }

  stopFollowingServerLog() {
    if (!this.logFollower) return;
    clearInterval(this.logFollower.timer);
    this.logFollower = null;
  }

  async readServerLog(follower = this.logFollower) {
    if (!follower || follower.reading) return;
    follower.reading = true;
    let handle = null;
    try {
      handle = await fs.open(this.serverLogPath, 'r');
      const { size } = await handle.stat();
      if (size < follower.offset) {
        // Truncated by a new start.
        follower.offset = 0;
        follower.partial = '';
      }
      if (size > follower.offset) {
        const length = Math.min(size - follower.offset, LOG_READ_MAX_BYTES);
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, follower.offset);
        follower.offset += bytesRead;
        const lines = (follower.partial + buffer.toString('utf8', 0, bytesRead)).split(/\r?\n/);
        follower.partial = lines.pop() ?? '';
        for (const line of lines) this.appendStartupLog(line);
      }
    } catch {
      // No log yet, or it went away: nothing to copy.
    } finally {
      await handle?.close().catch(() => {});
      follower.reading = false;
    }
  }

  async serverLogSize() {
    try {
      return (await fs.stat(this.serverLogPath)).size;
    } catch {
      return 0;
    }
  }

  /** Re-adopts a server this app started in a previous run and that is still alive and healthy. */
  async adoptOwnedServer() {
    const record = await this.readOwnedRecord();
    if (!record) return null;

    const baseUrl = `http://${HOST}:${record.port}`;
    if (!this.deps.isPidAlive(record.pid)) {
      await fs.rm(this.ownedServerPath, { force: true });
      return null;
    }

    // The pid may now belong to another program (reboot, crash): only then is the record stale,
    // and that process is never touched. One that may still be our server is never doubled.
    const kind = await this.classifyRecordedProcess(record);
    if (kind === 'foreign') {
      this.appendStartupLog(`pid ${record.pid} is no longer the Local CodeCLI started by the app: record discarded`);
      await fs.rm(this.ownedServerPath, { force: true });
      return null;
    }
    if (kind === 'unknown') {
      this.appendStartupLog(`pid ${record.pid} cannot be identified and does not answer on port ${record.port}: no second server is started`);
      throw new Error(`${t('serverNotStopped')} (pid ${record.pid})`);
    }

    if (await this.isHealthyWithRetries(baseUrl, record.pid)) {
      this.ownsServer = true;
      this.adoptedPid = record.pid;
      this.adoptedRecord = record;
      this.localServerPort = record.port;
      this.followServerLog(await this.serverLogSize());
      const displayUrl = getDisplayUrl(baseUrl);
      this.appendStartupLog(`Adopted Local CodeCLI started by the app at ${displayUrl}`);
      return displayUrl;
    }

    // Ours, alive, but not answering: stop it before starting another one, so two servers never
    // share the same database. The new one takes its port back.
    this.appendStartupLog(`Local CodeCLI started by the app (pid ${record.pid}) does not answer: stopping it`);
    this.adoptedPid = record.pid;
    this.adoptedRecord = record;
    if (!(await this.stopOwnedProcess())) {
      // Still alive after the hard kill: a second server must not start beside it.
      throw new Error(`${t('serverNotStopped')} (pid ${record.pid})`);
    }
    return { relaunchPort: record.port };
  }

  /** /health with a few retries; gives up early once the process is gone. */
  async isHealthyWithRetries(baseUrl, pid) {
    const delays = this.deps.healthRetryDelaysMs || [];
    for (let attempt = 0; ; attempt += 1) {
      if (await isCodeCliServer(baseUrl, this.deps.requestJson)) return true;
      if (attempt >= delays.length || !this.deps.isPidAlive(pid)) return false;
      await sleep(delays[attempt]);
    }
  }

  /** Starts a new server owned by the app and waits until it is healthy. */
  async launchOwnedServer({ preferredPort = null } = {}) {
    const serverEntry = await this.resolveServerEntry();

    const port = preferredPort && await this.deps.isPortAvailable(preferredPort, this.getServerBindHost())
      ? preferredPort
      : await chooseServerPort(this.getServerBindHost(), this.deps.isPortAvailable, this.deps.getFreePort);
    const serverUrl = `http://${HOST}:${port}`;
    const displayUrl = `http://${DISPLAY_HOST}:${port}`;
    this.localServerPort = port;
    const child = this.startBundledServer(port, serverEntry);
    // A child that exits (or never starts: 'error' without 'exit') during the start fails it at
    // once instead of after the whole timeout.
    let childExited = false;
    child.once('exit', () => { childExited = true; });
    child.once('error', () => { childExited = true; });
    await this.writeOwnedRecord(child.pid, port, serverEntry);

    const ready = await waitForCodeCliServer(
      serverUrl,
      SERVER_START_TIMEOUT_MS,
      this.deps.requestJson,
      () => childExited,
    );
    if (!ready) {
      const recentLogs = this.getStartupLogs().slice(-20).join('\n');
      await this.stopOwnedProcess();
      this.localServerPort = null;
      throw new Error([
        t('serverNotReady', { url: displayUrl }),
        recentLogs || t('noLogs'),
      ].join('\n\n'));
    }

    this.appendStartupLog(`Local CodeCLI ready at ${displayUrl}`);
    return displayUrl;
  }

  async resolveLocalServerUrl() {
    const defaultUrl = `http://${HOST}:${DEFAULT_PORT}`;
    const defaultDisplayUrl = `http://${DISPLAY_HOST}:${DEFAULT_PORT}`;
    const devUrl = process.env.ELECTRON_DEV_URL;
    const forceOwnServer = process.env.ELECTRON_FORCE_OWN_SERVER === '1';

    if (devUrl) {
      const ready = await waitForCodeCliServer(defaultUrl, SERVER_START_TIMEOUT_MS, this.deps.requestJson);
      if (!ready) {
        throw new Error(t('serverNotReady', { url: defaultDisplayUrl }));
      }
      this.localServerPort = DEFAULT_PORT;
      return devUrl;
    }

    const adopted = await this.adoptOwnedServer();
    if (typeof adopted === 'string') return adopted;
    const preferredPort = adopted?.relaunchPort ?? null;

    if (!forceOwnServer && preferredPort === null) {
      const candidateUrls = await getExistingServerCandidateUrls(defaultUrl, this.serverMarkerPath);
      for (const candidateUrl of candidateUrls) {
        if (await isCodeCliServer(candidateUrl, this.deps.requestJson)) {
          const displayUrl = getDisplayUrl(candidateUrl);
          this.localServerPort = getPortFromUrl(candidateUrl);
          this.appendStartupLog(`Using existing Local CodeCLI at ${displayUrl}`);
          return displayUrl;
        }
      }
    }

    try {
      return await this.launchOwnedServer({ preferredPort });
    } catch (error) {
      this.ownsServer = false;
      throw error;
    }
  }

  /** Runs one start or restart at a time; a call made meanwhile gets the same result. */
  runExclusive(task) {
    if (!this.inFlight) {
      this.inFlight = Promise.resolve()
        .then(task)
        .finally(() => { this.inFlight = null; });
    }
    return this.inFlight;
  }

  async ensureLocalServer() {
    if (this.localServerUrl) return this.localServerUrl;
    return this.runExclusive(async () => {
      if (!this.localServerUrl) {
        this.localServerUrl = await this.resolveLocalServerUrl();
      }
      return this.localServerUrl;
    });
  }

  /** True while a start or restart is under way. */
  isStarting() {
    return this.inFlight !== null;
  }

  async getResolvedTarget() {
    await this.ensureLocalServer();
    return {
      kind: 'local',
      name: 'Local CodeCLI',
      url: this.localServerUrl,
    };
  }

  async loadLocalTarget() {
    return {
      pendingTarget: this.getPendingTarget(),
      target: await this.getResolvedTarget(),
    };
  }

  /** True when the server in use was started by the app, in this run or a previous one. */
  isOwnedServer() {
    return this.ownsServer;
  }

  hasOwnedServer() {
    return this.isOwnedServer();
  }

  detachOwnedServer() {
    this.stopFollowingServerLog();
    if (!this.ownedServerProcess) return;
    this.ownedServerProcess.unref();
    this.ownedServerProcess = null;
  }

  /** Whether the server process the app owns (spawned or adopted) still runs. */
  isServerProcessAlive() {
    const child = this.ownedServerProcess;
    if (child) {
      return (child.exitCode === null || child.exitCode === undefined)
        && Number.isInteger(child.pid)
        && this.deps.isPidAlive(child.pid);
    }
    if (this.adoptedPid !== null) return this.deps.isPidAlive(this.adoptedPid);
    return false;
  }

  /** Whether the server port accepts a TCP connection (a busy server still does). */
  async canConnectToServerPort() {
    if (!this.localServerPort) return false;
    try {
      return Boolean(await this.deps.canConnect(HOST, this.localServerPort));
    } catch {
      return false;
    }
  }

  /** Stops the owned process (spawned or adopted) and removes the ownership file. */
  async stopOwnedProcess() {
    const child = this.ownedServerProcess;
    const adoptedPid = this.adoptedPid;
    const adoptedRecord = this.adoptedRecord;
    this.ownedServerProcess = null;
    this.adoptedPid = null;
    this.adoptedRecord = null;
    this.stopFollowingServerLog();

    const stopTimeoutMs = this.deps.stopTimeoutMs ?? STOP_TIMEOUT_MS;
    let adoptedKind = null;
    if (child) {
      // A child that never started (spawn 'error') has no pid and nothing to wait for.
      let childExited = (child.exitCode !== null && child.exitCode !== undefined) || !Number.isInteger(child.pid);
      const exited = () => new Promise((resolve) => {
        if (childExited) return resolve();
        const timeout = setTimeout(resolve, stopTimeoutMs);
        child.once('exit', () => {
          childExited = true;
          clearTimeout(timeout);
          resolve();
        });
      });
      // Politely, then for good; never on to a new server while it lives.
      for (const signal of ['SIGTERM', 'SIGKILL']) {
        if (childExited) break;
        try {
          child.kill(signal);
        } catch {
          // Already gone.
        }
        await exited();
      }
      if (!childExited) {
        this.appendStartupLog(`Local CodeCLI (pid ${child.pid}) did not stop`);
        return false;
      }
    } else if (adoptedPid !== null && this.deps.isPidAlive(adoptedPid)
      && (adoptedKind = await this.classifyRecordedProcess(adoptedRecord)) !== 'ours') {
      if (adoptedKind === 'unknown') {
        // Maybe still ours: never killed blind, and never replaced while it may hold the database.
        this.adoptedPid = adoptedPid;
        this.adoptedRecord = adoptedRecord;
        this.appendStartupLog(`pid ${adoptedPid} cannot be identified: not stopping it`);
        return false;
      }
      // The pid now belongs to another process: ours is already gone, and that one is not touched.
      this.appendStartupLog(`pid ${adoptedPid} is no longer the Local CodeCLI started by the app: not stopping it`);
    } else if (adoptedPid !== null) {
      for (const signal of ['SIGTERM', 'SIGKILL']) {
        if (!this.deps.isPidAlive(adoptedPid)) break;
        try {
          this.deps.killPid(adoptedPid, signal);
        } catch {
          // Already gone.
        }
        const deadline = Date.now() + stopTimeoutMs;
        while (this.deps.isPidAlive(adoptedPid) && Date.now() < deadline) {
          await sleep(Math.min(100, stopTimeoutMs));
        }
      }
      if (this.deps.isPidAlive(adoptedPid)) {
        // Still ours: the ownership file stays, so the next start finds it again.
        this.adoptedPid = adoptedPid;
        this.adoptedRecord = adoptedRecord;
        this.appendStartupLog(`Local CodeCLI (pid ${adoptedPid}) did not stop`);
        return false;
      }
    }

    await fs.rm(this.ownedServerPath, { force: true });
    return true;
  }

  /**
   * Prima di sostituire i dati di ~/.codecli (importazione da CloudCLI) nessun server deve
   * averli aperti: quello dell'app, avviato ora o in un'esecuzione precedente, si ferma
   * (il prossimo ensureLocalServer ne avvia uno nuovo); uno avviato a parte fa fallire
   * l'importazione, che si ripropone al prossimo avvio.
   */
  async stopServerForDataImport() {
    return this.runExclusive(async () => {
      if (!this.ownedServerProcess && this.adoptedPid === null) {
        await this.adoptOwnedServer();
      }
      if (this.ownedServerProcess || this.adoptedPid !== null) {
        this.ownsServer = false;
        if (!(await this.stopOwnedProcess())) {
          throw new Error(t('importServerNotStopped'));
        }
      }
      this.localServerUrl = null;
      this.localServerPort = null;
      const candidateUrls = await getExistingServerCandidateUrls(`http://${HOST}:${DEFAULT_PORT}`, this.serverMarkerPath);
      for (const candidateUrl of candidateUrls) {
        if (await isCodeCliServer(candidateUrl, this.deps.requestJson)) {
          throw new Error(t('importServerInUse', { url: getDisplayUrl(candidateUrl) }));
        }
      }
    });
  }

  async shutdownOwnedServer() {
    if (!this.ownsServer) return;
    this.ownsServer = false;
    await this.stopOwnedProcess();
  }

  /** Stops and restarts the server the app owns; returns the new URL. */
  async restartOwnedServer() {
    // A restart asked while the server is starting (or restarting) waits for that one.
    if (this.inFlight) return this.inFlight;
    if (!this.ownsServer) {
      throw new Error('not-owned');
    }

    return this.runExclusive(async () => {
      if (!(await this.stopOwnedProcess())) {
        throw new Error(t('serverNotStopped'));
      }
      this.localServerUrl = null;
      this.localServerPort = null;
      this.localServerUrl = await this.launchOwnedServer();
      return this.localServerUrl;
    });
  }
}

export { DEFAULT_PORT, getNodeRuntime, HOST };