import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { getHookStatus, installHooks, uninstallHooks } from '../claude-hooks.installer.js';

const MARKER = 'cloudcli-claude-hook';

async function withTemp(run: (settingsPath: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cloudcli-hooks-'));
  try {
    await run(path.join(dir, 'settings.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const readJson = async (p: string) => JSON.parse(await readFile(p, 'utf8'));
const exists = (p: string) => stat(p).then(() => true, () => false);

test('claude-hooks installer: install on a missing file creates both hook entries', async () => {
  await withTemp(async (settingsPath) => {
    assert.deepEqual(await getHookStatus(settingsPath), { installed: false });
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    for (const [event, timeout] of [['Notification', 10], ['PermissionRequest', 600]] as const) {
      assert.equal(json.hooks[event].length, 1);
      const entry = json.hooks[event][0];
      assert.equal(entry.matcher, '*');
      assert.equal(entry.hooks[0].type, 'command');
      assert.equal(entry.hooks[0].timeout, timeout);
      assert.ok(entry.hooks[0].command.includes(MARKER));
      assert.ok(entry.hooks[0].command.includes(process.execPath));
      assert.ok(entry.hooks[0].command.includes('hook-cli.js'));
    }
    assert.deepEqual(await getHookStatus(settingsPath), { installed: true });
  });
});

test('claude-hooks installer: install keeps other keys and other hooks untouched', async () => {
  await withTemp(async (settingsPath) => {
    const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] };
    const original = { model: 'opus', permissions: { allow: ['Bash(ls)'] }, hooks: { Notification: [other], PreToolUse: [other] } };
    await writeFile(settingsPath, JSON.stringify(original, null, 2));
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    assert.equal(json.model, 'opus');
    assert.deepEqual(json.permissions, original.permissions);
    assert.deepEqual(json.hooks.PreToolUse, [other]);
    assert.equal(json.hooks.Notification.length, 2);
    assert.deepEqual(json.hooks.Notification[0], other);
    assert.equal(json.hooks.PermissionRequest.length, 1);
  });
});

test('claude-hooks installer: installing twice does not duplicate entries', async () => {
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    assert.equal(json.hooks.Notification.length, 1);
    assert.equal(json.hooks.PermissionRequest.length, 1);
  });
});

test('claude-hooks installer: the backup is created only the first time, from the original file', async () => {
  await withTemp(async (settingsPath) => {
    const backup = settingsPath + '.cloudcli-bak';
    await writeFile(settingsPath, '{"model":"opus"}');
    await installHooks(settingsPath);
    assert.equal(await readFile(backup, 'utf8'), '{"model":"opus"}');
    await installHooks(settingsPath);
    assert.equal(await readFile(backup, 'utf8'), '{"model":"opus"}');
  });
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    assert.equal(await exists(settingsPath + '.cloudcli-bak'), false);
  });
});

test('claude-hooks installer: uninstall removes only marked entries and empty arrays', async () => {
  await withTemp(async (settingsPath) => {
    const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] };
    await writeFile(settingsPath, JSON.stringify({ model: 'opus', hooks: { Notification: [other] } }));
    await installHooks(settingsPath);
    await uninstallHooks(settingsPath);
    const json = await readJson(settingsPath);
    assert.equal(json.model, 'opus');
    assert.deepEqual(json.hooks, { Notification: [other] });
    assert.deepEqual(await getHookStatus(settingsPath), { installed: false });
  });
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    await uninstallHooks(settingsPath);
    const json = await readJson(settingsPath);
    assert.equal(json.hooks, undefined);
  });
});

test('claude-hooks installer: uninstall on a missing file is a no-op', async () => {
  await withTemp(async (settingsPath) => {
    await uninstallHooks(settingsPath);
    assert.equal(await exists(settingsPath), false);
  });
});

test('claude-hooks installer: invalid JSON is refused and the file is left unchanged', async () => {
  await withTemp(async (settingsPath) => {
    const bad = '{ // comment\n "model": "opus" }';
    await writeFile(settingsPath, bad);
    await assert.rejects(() => installHooks(settingsPath), /not valid JSON/i);
    await assert.rejects(() => uninstallHooks(settingsPath), /not valid JSON/i);
    assert.equal(await readFile(settingsPath, 'utf8'), bad);
    assert.equal(await exists(settingsPath + '.cloudcli-bak'), false);
  });
});

test('claude-hooks installer: status needs both events', async () => {
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    delete json.hooks.PermissionRequest;
    await writeFile(settingsPath, JSON.stringify(json));
    assert.deepEqual(await getHookStatus(settingsPath), { installed: false });
  });
});
