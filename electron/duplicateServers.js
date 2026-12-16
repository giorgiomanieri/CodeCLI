import { execFile } from 'node:child_process';

import { isCodeCliServer } from './localServer.js';

const CHECK_INTERVAL_MS = 10 * 60 * 1000;
// Half an hour with nobody connected: a test server still being looked at holds a connection open.
const IDLE_CHECKS_BEFORE_STOP = 3;
const COMMAND_TIMEOUT_MS = 30000;
const SERVER_ENTRY = /(^|[\\/\s"])server[\\/]index\.[jt]s\b/i;

// Programs that only start another one: alive or not, they say nothing about who wanted the server.
const LAUNCHER = /^(env|node|npm|npx|tsx|timeout|nohup)$/i;
const SHELL = /^(bash|sh|cmd|powershell|pwsh)$/i;
const SHELL_KEPT_OPEN = /\s(-noexit|\/k)\b/i;
// "bash -c …", "cmd /c …", "powershell -Command …", "bash script": not a shell somebody types in.
const SHELL_WITH_TASK = /\s(\/[a-z]\s+)*(-c|\/c|-command|-file|-encodedcommand|[^-\s/]\S*|\/\w+\/\S+)(\s|$)/i;

/** Whether a process only passes a command on, rather than being where somebody works. */
function isPassingThrough(commandLine) {
  const [, quoted, plain, rest] = /^\s*(?:"([^"]+)"|(\S+))(.*)$/s.exec(commandLine ?? '') ?? [];
  const name = (quoted ?? plain ?? '').split(/[\\/]/).pop().replace(/\.exe$/i, '');
  return LAUNCHER.test(name) || (SHELL.test(name) && !SHELL_KEPT_OPEN.test(rest) && SHELL_WITH_TASK.test(rest));
}

// One line of JSON: every process, and the TCP ports each one listens on or is connected through.
const SNAPSHOT_SCRIPT = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  "$processes = Get-CimInstance Win32_Process | ForEach-Object { @{ pid = [int]$_.ProcessId; parentPid = [int]$_.ParentProcessId; commandLine = [string]$_.CommandLine; startTime = $(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }) } }",
  "$connections = Get-NetTCPConnection -State Listen,Established -ErrorAction SilentlyContinue | ForEach-Object { @{ pid = [int]$_.OwningProcess; port = [int]$_.LocalPort; listening = ($_.State -eq 'Listen') } }",
  '@{ processes = @($processes); connections = @($connections) } | ConvertTo-Json -Compress -Depth 4',
].join('; ');

function run(command, args) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: COMMAND_TIMEOUT_MS, windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      resolve(error ? null : stdout);
    });
  });
}

async function readSnapshot() {
  const output = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SNAPSHOT_SCRIPT]);
  try {
    return output ? JSON.parse(output) : null;
  } catch {
    return null;
  }
}

/** Stops a process with everything it started: a server leaves its terminals and plugins behind otherwise. */
async function stopProcessTree(pid) {
  return (await run('taskkill', ['/pid', String(pid), '/T', '/F'])) !== null;
}

/**
 * The other servers in `snapshot` that were left behind, as `{ pid, port, startTime, isIdle }`.
 * Only two kinds count: one started from inside this app (an agent trying something out in one of
 * its sessions) and one whose starter is gone. A server somebody runs in a terminal of their own
 * is neither, and is not in the list.
 */
export function findLeftoverServers(snapshot, ownPort) {
  const { processes, connections } = snapshot;
  const byPid = new Map(processes.map((process) => [process.pid, process]));
  const ownPid = connections.find((connection) => connection.listening && connection.port === ownPort)?.pid;
  // Without knowing which one is ours, any of them could be.
  if (!byPid.has(ownPid)) return [];

  // Windows reuses pids: a "parent" younger than its child is another program.
  const parentOf = (process) => {
    const parent = byPid.get(process.parentPid);
    return parent && parent.pid !== process.pid && parent.startTime <= process.startTime ? parent : null;
  };
  const ancestorsOf = (process) => {
    const ancestors = [];
    for (let parent = parentOf(process); parent && !ancestors.includes(parent.pid); parent = parentOf(byPid.get(parent.pid))) {
      ancestors.push(parent.pid);
    }
    return ancestors;
  };
  // Its starter is gone when nothing is left above it but programs that were passing the command on.
  // Git Bash leaves one of those behind (env.exe) even while the session that typed it is still there.
  const isAbandoned = (process) => ancestorsOf(process).every((pid) => isPassingThrough(byPid.get(pid).commandLine));
  const ownAncestors = ancestorsOf(byPid.get(ownPid));

  return processes
    .filter((process) => process.pid !== ownPid && SERVER_ENTRY.test(process.commandLine ?? '') && !ownAncestors.includes(process.pid))
    .filter((process) => ancestorsOf(process).includes(ownPid) || isAbandoned(process))
    .flatMap((process) => {
      const port = connections.find((connection) => connection.listening && connection.pid === process.pid)?.port;
      if (!port) return [];
      const isIdle = !connections.some((connection) => !connection.listening && connection.pid === process.pid && connection.port === port);
      return [{ pid: process.pid, port, startTime: process.startTime, isIdle }];
    });
}

/**
 * Used by main.js while the app is open: stops the CodeCLI servers that tests and trials left
 * running beside the app's own, once nobody has been connected to them for a while.
 * Windows only, where a program outlives the terminal that started it.
 */
export class DuplicateServerCleaner {
  constructor({ getOwnPort, log, deps = {} }) {
    this.getOwnPort = getOwnPort;
    this.log = log;
    this.deps = { readSnapshot, stopProcessTree, isCodeCliServer, ...deps };
    // "pid:start time" -> consecutive checks that found that server with nobody connected.
    this.idleChecks = new Map();
    this.timer = null;
  }

  start() {
    if (this.timer || process.platform !== 'win32') return;
    this.timer = setInterval(() => {
      this.check().catch((error) => this.log(`duplicate server check failed: ${error?.message || error}`));
    }, CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  async check() {
    const ownPort = this.getOwnPort();
    const snapshot = ownPort ? await this.deps.readSnapshot() : null;
    const idleServers = snapshot ? findLeftoverServers(snapshot, ownPort).filter((server) => server.isIdle) : [];

    const previous = this.idleChecks;
    this.idleChecks = new Map();
    for (const server of idleServers) {
      const key = `${server.pid}:${server.startTime}`;
      const checks = (previous.get(key) ?? 0) + 1;
      this.idleChecks.set(key, checks);
      if (checks < IDLE_CHECKS_BEFORE_STOP) continue;
      // Other programs have a server/index.js too; only ours answers as CodeCLI.
      if (!(await this.deps.isCodeCliServer(`http://127.0.0.1:${server.port}`))) continue;
      const isStopped = await this.deps.stopProcessTree(server.pid);
      this.log(`duplicate CodeCLI server on port ${server.port} (pid ${server.pid}) ${isStopped ? 'stopped: nobody was using it' : 'could not be stopped'}`);
    }
  }
}
