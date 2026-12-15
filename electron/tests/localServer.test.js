import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { LocalServerController } from '../localServer.js';

const HEALTHY = { ok: true, json: { status: 'ok', app: 'codecli', installMode: 'bundled' } };
const DOWN = { ok: false, json: null };

async function makeHarness(t, { healthy = {}, alivePids = [], depsOverride = {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloudcli-localserver-'));
  const previousEntry = process.env.CODECLI_SERVER_ENTRY;
  process.env.CODECLI_SERVER_ENTRY = path.join(dir, 'dist-server', 'server', 'index.js');
  t.after(async () => {
    if (previousEntry === undefined) delete process.env.CODECLI_SERVER_ENTRY;
    else process.env.CODECLI_SERVER_ENTRY = previousEntry;
    await fs.rm(dir, { recursive: true, force: true });
  });

  const state = {
    // port -> /health response; a missing port means nothing listens there
    healthy: { ...healthy },
    alive: new Set(alivePids),
    spawns: [],
    killed: [],
    nextPid: 9000,
    // pid -> what the OS says about the process (start time, command line)
    identities: {},
  };

  const deps = {
    requestJson: async (url) => {
      const port = Number(new URL(url).port);
      return state.healthy[port] ?? DOWN;
    },
    isPidAlive: (pid) => state.alive.has(pid),
    getProcessIdentity: async (pid) => state.identities[pid] ?? null,
    killPid: (pid) => {
      state.killed.push(pid);
      state.alive.delete(pid);
    },
    isPortAvailable: async (port) => !(port in state.healthy),
    getFreePort: async () => 4777,
    spawnServer: (command, args, options) => {
      const child = new EventEmitter();
      child.pid = state.nextPid++;
      child.stdout = null;
      child.stderr = null;
      child.unref = () => {};
      child.kill = () => {
        state.alive.delete(child.pid);
        delete state.healthy[Number(options.env.SERVER_PORT)];
        child.emit('exit', 0, null);
      };
      state.alive.add(child.pid);
      state.identities[child.pid] = { startTime: 1_700_000_000_000 + child.pid, commandLine: `${command} ${args.join(' ')}` };
      state.healthy[Number(options.env.SERVER_PORT)] = HEALTHY;
      state.spawns.push({ command, args, options, child });
      return child;
    },
    ...depsOverride,
  };

  const ownedServerPath = path.join(dir, 'desktop-owned-server.json');
  const serverLogPath = path.join(dir, 'desktop-server.log');
  const controller = new LocalServerController({
    appRoot: dir,
    settingsPath: path.join(dir, 'settings.json'),
    serverMarkerPath: path.join(dir, 'local-server.json'),
    ownedServerPath,
    serverLogPath,
    deps,
  });
  t.after(() => controller.stopFollowingServerLog());
  // A record left by a previous run for a process that really is that server.
  const ownRecord = async (pid, port) => {
    state.identities[pid] = { startTime: 1_600_000_000_000, commandLine: `node ${process.env.CODECLI_SERVER_ENTRY}` };
    await fs.writeFile(ownedServerPath, JSON.stringify({
      pid, port, startedAt: '2026-12-14T10:00:00Z', processStart: 1_600_000_000_000, marker: process.env.CODECLI_SERVER_ENTRY,
    }));
  };
  return { dir, state, controller, ownedServerPath, serverLogPath, ownRecord };
}

test('withoutTheBundledServerItFailsClearlyAndNeverDownloadsOne', async (t) => {
  const { dir, controller } = await makeHarness(t);
  const previousEntry = process.env.CODECLI_SERVER_ENTRY;
  delete process.env.CODECLI_SERVER_ENTRY;
  t.after(() => {
    if (previousEntry === undefined) delete process.env.CODECLI_SERVER_ENTRY;
    else process.env.CODECLI_SERVER_ENTRY = previousEntry;
  });

  // CloudCLI's ELECTRON_SERVER_ENTRY (often set for the user) must never redirect CodeCLI.
  const previousLegacy = process.env.ELECTRON_SERVER_ENTRY;
  process.env.ELECTRON_SERVER_ENTRY = path.join(dir, 'cloudcli', 'dist-server', 'server', 'index.js');
  t.after(() => {
    if (previousLegacy === undefined) delete process.env.ELECTRON_SERVER_ENTRY;
    else process.env.ELECTRON_SERVER_ENTRY = previousLegacy;
  });

  await assert.rejects(controller.resolveServerEntry(), /npm run build/);

  // With dist-server built it is the entry, whatever CODECLI_USE_INSTALLED_SERVER says.
  const entry = path.join(dir, 'dist-server', 'server', 'index.js');
  await fs.mkdir(path.dirname(entry), { recursive: true });
  await fs.writeFile(entry, '');
  assert.equal(await controller.resolveServerEntry(), entry);
});

test('noServerBundleDownloader', async () => {
  // Updates never install CloudCLI: the app ships no downloader of cloudcli-local-server bundles.
  const source = await fs.readFile(new URL('../localServer.js', import.meta.url), 'utf8');
  assert.equal(/serverInstaller|cloudcli-local-server|releases\/download/.test(source), false);
  await assert.rejects(fs.access(new URL('../serverInstaller.js', import.meta.url)));
});

test('bindHostIsAlwaysLan', async (t) => {
  const { dir, controller } = await makeHarness(t);
  await fs.writeFile(
    path.join(dir, 'settings.json'),
    JSON.stringify({ exposeLocalServerOnNetwork: false, themeMode: 'dark' }),
  );
  await controller.loadDesktopSettings();

  assert.equal(controller.getServerBindHost(), '0.0.0.0');
  assert.deepEqual(controller.getSettings(), { keepLocalServerRunning: false });
});

test('adoptsOwnedServerFromPreviousRun', async (t) => {
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await ownRecord(1234, 4555);

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(controller.isOwnedServer(), true);
  assert.equal(state.spawns.length, 0);
});

test('staleOwnershipFileIsIgnoredAndRemoved', async (t) => {
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, { alivePids: [] });
  await ownRecord(1234, 4555);

  await controller.ensureLocalServer();

  assert.equal(state.spawns.length, 1);
  const record = JSON.parse(await fs.readFile(ownedServerPath, 'utf8'));
  assert.equal(record.pid, state.spawns[0].child.pid);
});

test('manualServerIsNotOwned', async (t) => {
  const { dir, state, controller, ownedServerPath } = await makeHarness(t, { healthy: { 4555: HEALTHY } });
  await fs.writeFile(path.join(dir, 'local-server.json'), JSON.stringify({ pid: 77, port: 4555, url: 'http://127.0.0.1:4555' }));

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(controller.isOwnedServer(), false);
  assert.equal(state.spawns.length, 0);
  await assert.rejects(() => controller.restartOwnedServer(), /not-owned/);
  await controller.shutdownOwnedServer();
  assert.deepEqual(state.killed, []);
  await assert.rejects(() => fs.access(ownedServerPath));
});

test('foreignProcessOnPortIsSkipped', async (t) => {
  // Something answers /health on 3011 but it is not CodeCLI (no installMode).
  const { state, controller } = await makeHarness(t, {
    healthy: { 3011: { ok: true, json: { status: 'ok' } } },
  });

  const url = await controller.ensureLocalServer();

  assert.equal(state.spawns.length, 1);
  assert.equal(state.spawns[0].options.env.SERVER_PORT, '4777');
  assert.equal(state.spawns[0].options.env.HOST, '0.0.0.0');
  assert.equal(url, 'http://localhost:4777');
  assert.equal(controller.isOwnedServer(), true);
});

test('cloudCliServerOnPortIsNotAdopted', async (t) => {
  // CloudCLI answers /health like CodeCLI did before the rename (installMode, no app): never adopt it.
  const { state, controller } = await makeHarness(t, {
    healthy: { 3011: { ok: true, json: { status: 'ok', installMode: 'npm' } } },
  });

  const url = await controller.ensureLocalServer();

  assert.equal(state.spawns.length, 1);
  assert.equal(url, 'http://localhost:4777');
  assert.equal(controller.isOwnedServer(), true);
});

test('restartOwnedServerRespawns', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t);
  await controller.ensureLocalServer();
  const first = state.spawns[0].child;
  assert.equal(JSON.parse(await fs.readFile(ownedServerPath, 'utf8')).pid, first.pid);

  const url = await controller.restartOwnedServer();

  assert.equal(state.spawns.length, 2);
  assert.equal(state.alive.has(first.pid), false);
  assert.equal(url, 'http://localhost:3011');
  assert.equal(controller.getLocalServerUrl(), url);
  assert.equal(controller.isOwnedServer(), true);
  const record = JSON.parse(await fs.readFile(ownedServerPath, 'utf8'));
  assert.equal(record.pid, state.spawns[1].child.pid);
  assert.equal(record.port, 3011);
});

test('restartOwnedServerStopsAdoptedProcess', async (t) => {
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await ownRecord(1234, 4555);
  await controller.ensureLocalServer();
  delete state.healthy[4555];

  await controller.restartOwnedServer();

  assert.deepEqual(state.killed, [1234]);
  assert.equal(state.spawns.length, 1);
});

test('shutdownOwnedServerRemovesOwnershipFile', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t);
  await controller.ensureLocalServer();

  await controller.shutdownOwnedServer();

  assert.equal(controller.isOwnedServer(), false);
  assert.equal(state.alive.size, 0);
  await assert.rejects(() => fs.access(ownedServerPath));
});

test('aSlowHealthAtStartupDoesNotOrphanTheAdoptedServer', async (t) => {
  let slowAnswers = 2;
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0, 0, 0] },
  });
  const answer = state.healthy[4555];
  controller.deps.requestJson = async (url) => {
    const port = Number(new URL(url).port);
    if (port === 4555 && slowAnswers > 0) {
      slowAnswers -= 1;
      return DOWN;
    }
    return port === 4555 ? answer : (state.healthy[port] ?? DOWN);
  };
  await ownRecord(1234, 4555);

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(state.spawns.length, 0);
  assert.deepEqual(state.killed, []);
  assert.equal(controller.isOwnedServer(), true);
});

test('anAdoptedServerThatStaysUnhealthyIsStoppedAndRelaunchedOnItsPort', async (t) => {
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0, 0] },
  });
  await ownRecord(1234, 4555);

  const url = await controller.ensureLocalServer();

  assert.deepEqual(state.killed, [1234], 'the old server is ours: it is stopped, never left running');
  assert.equal(state.spawns.length, 1);
  assert.equal(state.spawns[0].options.env.SERVER_PORT, '4555');
  assert.equal(url, 'http://localhost:4555');
  const record = JSON.parse(await fs.readFile(ownedServerPath, 'utf8'));
  assert.equal(record.pid, state.spawns[0].child.pid);
});

test('concurrentStartsLaunchOneServer', async (t) => {
  const { state, controller } = await makeHarness(t);

  const [first, second] = await Promise.all([controller.ensureLocalServer(), controller.ensureLocalServer()]);

  assert.equal(state.spawns.length, 1);
  assert.equal(first, second);
});

test('aRestartAskedDuringStartupDoesNotLaunchASecondServer', async (t) => {
  const { state, controller } = await makeHarness(t);
  const starting = controller.ensureLocalServer();
  await new Promise((resolve) => setImmediate(resolve));

  const [startedUrl, restartedUrl] = await Promise.all([starting, controller.restartOwnedServer()]);

  assert.equal(state.spawns.length, 1);
  assert.equal(startedUrl, restartedUrl);
});

test('concurrentRestartsRunOnce', async (t) => {
  const { state, controller } = await makeHarness(t);
  await controller.ensureLocalServer();

  await Promise.all([controller.restartOwnedServer(), controller.restartOwnedServer()]);

  assert.equal(state.spawns.length, 2);
});

test('restartAfterTheChildDiedStartsANewOne', async (t) => {
  const { state, controller } = await makeHarness(t);
  await controller.ensureLocalServer();
  state.spawns[0].child.kill();

  const url = await controller.restartOwnedServer();

  assert.equal(state.spawns.length, 2);
  assert.equal(url, 'http://localhost:3011');
});

test('aServerThatExitsAtLaunchFailsAtOnceAndCanBeRetried', async (t) => {
  let crash = true;
  const { state, controller } = await makeHarness(t);
  const spawnHealthy = controller.deps.spawnServer;
  controller.deps.spawnServer = (command, args, options) => {
    const child = spawnHealthy(command, args, options);
    if (crash) {
      delete state.healthy[Number(options.env.SERVER_PORT)];
      state.alive.delete(child.pid);
      setImmediate(() => child.emit('exit', 1, null));
    }
    return child;
  };
  const startedAt = Date.now();

  await assert.rejects(() => controller.ensureLocalServer(), /did not become ready/);
  assert.ok(Date.now() - startedAt < 5000, 'no wait for the full start timeout');
  assert.equal(controller.getLocalServerUrl(), null);

  crash = false;
  const url = await controller.ensureLocalServer();
  assert.equal(url, 'http://localhost:3011');
});

test('anUnhealthyAdoptedServerThatOutlivesTheStopIsKilledHarderAndNeverRunsBesideANewOne', async (t) => {
  const signals = [];
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: {
      healthRetryDelaysMs: [0],
      stopTimeoutMs: 20,
      // Ignores every signal: still there after the stop.
      killPid: (pid, signal) => { signals.push([pid, signal ?? 'SIGTERM']); },
    },
  });
  await ownRecord(1234, 4555);

  await assert.rejects(() => controller.ensureLocalServer(), /still running/);

  assert.deepEqual(signals, [[1234, 'SIGTERM'], [1234, 'SIGKILL']]);
  assert.equal(state.spawns.length, 0, 'no second server while the old one lives');
  await fs.access(ownedServerPath);
});

test('anAdoptedServerThatOnlyDiesOnTheHardKillIsReplacedOnItsPort', async (t) => {
  const signals = [];
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: {
      healthRetryDelaysMs: [0],
      stopTimeoutMs: 20,
      killPid: (pid, signal) => {
        signals.push(signal ?? 'SIGTERM');
        if (signal === 'SIGKILL') state.alive.delete(pid);
      },
    },
  });
  await ownRecord(1234, 4555);

  const url = await controller.ensureLocalServer();

  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(state.spawns.length, 1);
  assert.equal(url, 'http://localhost:4555');
});

test('aRestartWhoseChildOutlivesTheStopFailsInsteadOfStartingASecondServer', async (t) => {
  const { state, controller } = await makeHarness(t, { depsOverride: { stopTimeoutMs: 20 } });
  await controller.ensureLocalServer();
  const [{ child }] = state.spawns;
  const signals = [];
  child.kill = (signal) => { signals.push(signal); };

  await assert.rejects(() => controller.restartOwnedServer(), /still running/);

  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  assert.equal(state.spawns.length, 1);
});

test('aReusedPidWithAnotherStartTimeIsNeverKilled', async (t) => {
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0] },
  });
  await ownRecord(1234, 4555);
  // After a reboot the pid belongs to another program, started at another time.
  state.identities[1234] = { startTime: 1_650_000_000_000, commandLine: 'C:\\Windows\\explorer.exe' };

  const url = await controller.ensureLocalServer();

  assert.deepEqual(state.killed, [], 'a process that is not our server is never killed');
  assert.equal(state.alive.has(1234), true);
  assert.equal(state.spawns.length, 1);
  assert.equal(url, 'http://localhost:3011');
  const record = JSON.parse(await fs.readFile(ownedServerPath, 'utf8'));
  assert.equal(record.pid, state.spawns[0].child.pid);
});

test('aReusedPidRunningAnotherProgramIsNeverKilledEvenWithTheSameStartTime', async (t) => {
  const { state, controller, ownRecord } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0] },
  });
  await ownRecord(1234, 4555);
  state.identities[1234] = { ...state.identities[1234], commandLine: 'notepad.exe' };

  await controller.ensureLocalServer();

  assert.deepEqual(state.killed, []);
  assert.equal(state.spawns.length, 1);
});

test('aRecordWithoutIdentityIsStaleAndItsPidIsNeverKilled', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0] },
  });
  state.identities[1234] = { startTime: 1_600_000_000_000, commandLine: 'node whatever.js' };
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

  await controller.ensureLocalServer();

  assert.deepEqual(state.killed, []);
  assert.equal(state.spawns.length, 1);
});

test('aProcessWhoseIdentityCannotBeReadIsNeverKilledNorJoinedByASecondServer', async (t) => {
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0] },
  });
  await ownRecord(1234, 4555);
  delete state.identities[1234];

  // Alive, unreadable, silent on its port: it may still be our server on the database.
  await assert.rejects(controller.ensureLocalServer(), /1234/);

  assert.deepEqual(state.killed, []);
  assert.equal(state.spawns.length, 0);
  assert.equal(JSON.parse(await fs.readFile(ownedServerPath, 'utf8')).pid, 1234, 'the record stays');
});

test('anUnreadableIdentityWithOurHealthOnTheRecordedPortIsAdopted', async (t) => {
  const { state, controller, ownRecord } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await ownRecord(1234, 4555);
  delete state.identities[1234];

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(state.spawns.length, 0);
  assert.deepEqual(state.killed, []);
});

test('aLegacyRecordWithoutProcessStartOfALiveServerIsAdoptedNotDoubled', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  // Written by the previous version: no processStart, no marker.
  state.identities[1234] = { startTime: 1_600_000_000_000, commandLine: `node ${process.env.CODECLI_SERVER_ENTRY}` };
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(state.spawns.length, 0);
  assert.deepEqual(state.killed, []);
});

test('aLegacyRecordOfAnUnhealthyServerIsStoppedBeforeANewOneStarts', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0] },
  });
  state.identities[1234] = { startTime: 1_600_000_000_000, commandLine: `node ${process.env.CODECLI_SERVER_ENTRY}` };
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

  await controller.ensureLocalServer();

  assert.deepEqual(state.killed, [1234]);
  assert.equal(state.spawns.length, 1);
  assert.equal(state.spawns[0].options.env.SERVER_PORT, '4555');
});

test('ourServerAliveUnderAnotherStartTimeIsStillNeverDoubled', async (t) => {
  const { state, controller, ownRecord } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await ownRecord(1234, 4555);
  // The clock moved (or the start time is read differently): the command line still says it is ours.
  state.identities[1234] = { ...state.identities[1234], startTime: 1_650_000_000_000 };

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(state.spawns.length, 0);
});

test('theOwnershipRecordCarriesTheProcessIdentity', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t);

  await controller.ensureLocalServer();

  const record = JSON.parse(await fs.readFile(ownedServerPath, 'utf8'));
  const { child } = state.spawns[0];
  assert.equal(record.pid, child.pid);
  assert.equal(record.processStart, state.identities[child.pid].startTime);
  assert.equal(record.marker, process.env.CODECLI_SERVER_ENTRY);
});

test('aRestartNeverKillsAnAdoptedPidThatIsNoLongerOurServer', async (t) => {
  const { state, controller, ownRecord } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await ownRecord(1234, 4555);
  await controller.ensureLocalServer();
  // The adopted server died and its pid went to another program.
  delete state.healthy[4555];
  state.identities[1234] = { startTime: 1_650_000_000_000, commandLine: 'notepad.exe' };

  await controller.restartOwnedServer();

  assert.deepEqual(state.killed, []);
  assert.equal(state.spawns.length, 1);
});

test('theServerLogsToAFileNotToPipesSoItOutlivesTheApp', async (t) => {
  const { state, controller, serverLogPath } = await makeHarness(t);

  await controller.ensureLocalServer();

  const { stdio } = state.spawns[0].options;
  assert.equal(stdio[0], 'ignore');
  assert.equal(typeof stdio[1], 'number', 'stdout is a file descriptor, not a pipe');
  assert.equal(stdio[2], stdio[1], 'stderr goes to the same log file');
  await fs.appendFile(serverLogPath, 'hello from the server\nsecond line\n');
  const deadline = Date.now() + 3000;
  while (!controller.getStartupLogs().some((line) => line.endsWith('second line')) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const logs = controller.getStartupLogs();
  assert.ok(logs.some((line) => line.endsWith('hello from the server')), logs.join('\n'));
  assert.ok(logs.some((line) => line.endsWith('second line')), logs.join('\n'));
});

test('aSpawnErrorFailsTheStartAtOnce', async (t) => {
  const { state, controller } = await makeHarness(t);
  const spawnHealthy = controller.deps.spawnServer;
  controller.deps.spawnServer = (command, args, options) => {
    const child = spawnHealthy(command, args, options);
    delete state.healthy[Number(options.env.SERVER_PORT)];
    state.alive.delete(child.pid);
    child.pid = undefined;
    // ENOENT and the like: 'error' and never 'exit'.
    setImmediate(() => child.emit('error', new Error('spawn node ENOENT')));
    return child;
  };
  const startedAt = Date.now();

  await assert.rejects(() => controller.ensureLocalServer(), /did not become ready/);
  assert.ok(Date.now() - startedAt < 5000, 'no wait for the full start timeout');
});

test('isServerProcessAliveFollowsTheOwnedProcess', async (t) => {
  const { state, controller } = await makeHarness(t);
  assert.equal(controller.isServerProcessAlive(), false);
  await controller.ensureLocalServer();
  assert.equal(controller.isServerProcessAlive(), true);
  state.spawns[0].child.kill();
  assert.equal(controller.isServerProcessAlive(), false);
});

test('isServerProcessAliveFollowsAnAdoptedPid', async (t) => {
  const { state, controller, ownRecord } = await makeHarness(t, { healthy: { 4555: HEALTHY }, alivePids: [1234] });
  await ownRecord(1234, 4555);
  await controller.ensureLocalServer();
  assert.equal(controller.isServerProcessAlive(), true);
  state.alive.delete(1234);
  assert.equal(controller.isServerProcessAlive(), false);
});

test('canConnectToServerPortTriesATcpConnection', async (t) => {
  const seen = [];
  const { controller } = await makeHarness(t, {
    depsOverride: { canConnect: async (host, port) => { seen.push([host, port]); return true; } },
  });
  assert.equal(await controller.canConnectToServerPort(), false, 'no port yet');
  await controller.ensureLocalServer();
  assert.equal(await controller.canConnectToServerPort(), true);
  assert.deepEqual(seen, [['127.0.0.1', 3011]]);
});

test('beforeADataImportTheServerAdoptedFromAPreviousRunIsStoppedAndANewOneStartsAfter', async (t) => {
  const { state, controller, ownedServerPath, ownRecord } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await ownRecord(1234, 4555);

  await controller.stopServerForDataImport();

  assert.deepEqual(state.killed, [1234]);
  await assert.rejects(() => fs.access(ownedServerPath));
  delete state.healthy[4555];
  await controller.ensureLocalServer();
  assert.equal(state.spawns.length, 1);
});

test('beforeADataImportTheServerStartedInThisRunIsStoppedAndRestartedByTheNextStartup', async (t) => {
  const { state, controller } = await makeHarness(t);
  await controller.ensureLocalServer();

  await controller.stopServerForDataImport();

  assert.equal(state.alive.size, 0);
  assert.equal(controller.isOwnedServer(), false);
  await controller.ensureLocalServer();
  assert.equal(state.spawns.length, 2);
});

test('aCodeCliServerStartedOutsideTheAppMakesTheDataImportFailWithoutStoppingIt', async (t) => {
  const { dir, state, controller } = await makeHarness(t, { healthy: { 4555: HEALTHY } });
  await fs.writeFile(path.join(dir, 'local-server.json'), JSON.stringify({ pid: 77, port: 4555, url: 'http://127.0.0.1:4555' }));

  await assert.rejects(controller.stopServerForDataImport(), /close it/);
  assert.deepEqual(state.killed, []);
});

test('withNoServerRunningTheDataImportGoesAhead', async (t) => {
  const { state, controller } = await makeHarness(t);
  await controller.stopServerForDataImport();
  assert.equal(state.spawns.length, 0);
});
