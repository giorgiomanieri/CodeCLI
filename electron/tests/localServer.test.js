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
