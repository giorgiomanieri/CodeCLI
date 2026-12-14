import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { LocalServerController } from '../localServer.js';

const HEALTHY = { ok: true, json: { status: 'ok', installMode: 'bundled' } };
const DOWN = { ok: false, json: null };

async function makeHarness(t, { healthy = {}, alivePids = [], depsOverride = {} } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cloudcli-localserver-'));
  const previousEntry = process.env.ELECTRON_SERVER_ENTRY;
  process.env.ELECTRON_SERVER_ENTRY = path.join(dir, 'dist-server', 'server', 'index.js');
  t.after(async () => {
    if (previousEntry === undefined) delete process.env.ELECTRON_SERVER_ENTRY;
    else process.env.ELECTRON_SERVER_ENTRY = previousEntry;
    await fs.rm(dir, { recursive: true, force: true });
  });

  const state = {
    // port -> /health response; a missing port means nothing listens there
    healthy: { ...healthy },
    alive: new Set(alivePids),
    spawns: [],
    killed: [],
    nextPid: 9000,
  };

  const deps = {
    requestJson: async (url) => {
      const port = Number(new URL(url).port);
      return state.healthy[port] ?? DOWN;
    },
    isPidAlive: (pid) => state.alive.has(pid),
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
      state.healthy[Number(options.env.SERVER_PORT)] = HEALTHY;
      state.spawns.push({ command, args, options, child });
      return child;
    },
    ...depsOverride,
  };

  const ownedServerPath = path.join(dir, 'desktop-owned-server.json');
  const controller = new LocalServerController({
    appRoot: dir,
    settingsPath: path.join(dir, 'settings.json'),
    serverMarkerPath: path.join(dir, 'local-server.json'),
    ownedServerPath,
    deps,
  });
  return { dir, state, controller, ownedServerPath };
}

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
  const { state, controller, ownedServerPath } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(controller.isOwnedServer(), true);
  assert.equal(state.spawns.length, 0);
});

test('staleOwnershipFileIsIgnoredAndRemoved', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t, { alivePids: [] });
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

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
  // Something answers /health on 3001 but it is not CloudCLI (no installMode).
  const { state, controller } = await makeHarness(t, {
    healthy: { 3001: { ok: true, json: { status: 'ok' } } },
  });

  const url = await controller.ensureLocalServer();

  assert.equal(state.spawns.length, 1);
  assert.equal(state.spawns[0].options.env.SERVER_PORT, '4777');
  assert.equal(state.spawns[0].options.env.HOST, '0.0.0.0');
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
  assert.equal(url, 'http://localhost:3001');
  assert.equal(controller.getLocalServerUrl(), url);
  assert.equal(controller.isOwnedServer(), true);
  const record = JSON.parse(await fs.readFile(ownedServerPath, 'utf8'));
  assert.equal(record.pid, state.spawns[1].child.pid);
  assert.equal(record.port, 3001);
});

test('restartOwnedServerStopsAdoptedProcess', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t, {
    healthy: { 4555: HEALTHY },
    alivePids: [1234],
  });
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));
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
  const { state, controller, ownedServerPath } = await makeHarness(t, {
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
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

  const url = await controller.ensureLocalServer();

  assert.equal(url, 'http://localhost:4555');
  assert.equal(state.spawns.length, 0);
  assert.deepEqual(state.killed, []);
  assert.equal(controller.isOwnedServer(), true);
});

test('anAdoptedServerThatStaysUnhealthyIsStoppedAndRelaunchedOnItsPort', async (t) => {
  const { state, controller, ownedServerPath } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: { healthRetryDelaysMs: [0, 0] },
  });
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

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
  assert.equal(url, 'http://localhost:3001');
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
  assert.equal(url, 'http://localhost:3001');
});

test('anUnhealthyAdoptedServerThatOutlivesTheStopIsKilledHarderAndNeverRunsBesideANewOne', async (t) => {
  const signals = [];
  const { state, controller, ownedServerPath } = await makeHarness(t, {
    alivePids: [1234],
    depsOverride: {
      healthRetryDelaysMs: [0],
      stopTimeoutMs: 20,
      // Ignores every signal: still there after the stop.
      killPid: (pid, signal) => { signals.push([pid, signal ?? 'SIGTERM']); },
    },
  });
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

  await assert.rejects(() => controller.ensureLocalServer(), /still running/);

  assert.deepEqual(signals, [[1234, 'SIGTERM'], [1234, 'SIGKILL']]);
  assert.equal(state.spawns.length, 0, 'no second server while the old one lives');
  await fs.access(ownedServerPath);
});

test('anAdoptedServerThatOnlyDiesOnTheHardKillIsReplacedOnItsPort', async (t) => {
  const signals = [];
  const { state, controller, ownedServerPath } = await makeHarness(t, {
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
  await fs.writeFile(ownedServerPath, JSON.stringify({ pid: 1234, port: 4555, startedAt: '2026-12-14T10:00:00Z' }));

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
