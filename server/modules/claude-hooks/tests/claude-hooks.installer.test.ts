import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { getHookStatus, installHooks, uninstallHooks, upgradeInstalledHooks } from '../claude-hooks.installer.js';

const MARKER = 'codecli-claude-hook';

async function withTemp(run: (settingsPath: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'codecli-hooks-'));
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
    for (const [event, timeout] of [['Notification', 10], ['PermissionRequest', 86_400]] as const) {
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
    assert.equal(json.hooks.PreToolUse.length, 2);
    assert.deepEqual(json.hooks.PreToolUse[0], other);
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
    const backup = settingsPath + '.codecli-bak';
    await writeFile(settingsPath, '{"model":"opus"}');
    await installHooks(settingsPath);
    assert.equal(await readFile(backup, 'utf8'), '{"model":"opus"}');
    await installHooks(settingsPath);
    assert.equal(await readFile(backup, 'utf8'), '{"model":"opus"}');
  });
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    assert.equal(await exists(settingsPath + '.codecli-bak'), false);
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
    assert.equal(await exists(settingsPath + '.codecli-bak'), false);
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

const TOOL_ACTIVITY_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'StopFailure', 'SessionEnd', 'SessionStart'];

test('claude-hooks installer: tool-activity hooks are async with a short timeout', async () => {
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    for (const event of TOOL_ACTIVITY_EVENTS) {
      assert.equal(json.hooks[event].length, 1, event);
      const hook = json.hooks[event][0].hooks[0];
      assert.equal(hook.async, true, event);
      assert.equal(hook.timeout, 5, event);
      assert.ok(hook.command.includes(MARKER), event);
    }
    // The permission hook still waits for the answer.
    assert.equal(json.hooks.PermissionRequest[0].hooks[0].async, undefined);
  });
});

test('claude-hooks installer: upgrade adds the new events to an older installation only', async () => {
  await withTemp(async (settingsPath) => {
    const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] };
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    // What an older CodeCLI wrote: Notification and PermissionRequest only, beside a hook of the user's.
    for (const event of TOOL_ACTIVITY_EVENTS) delete json.hooks[event];
    json.hooks.PreToolUse = [other];
    await writeFile(settingsPath, JSON.stringify(json));
    assert.deepEqual(await getHookStatus(settingsPath), { installed: false });

    assert.equal(await upgradeInstalledHooks(settingsPath), true);
    const upgraded = await readJson(settingsPath);
    assert.deepEqual(await getHookStatus(settingsPath), { installed: true });
    assert.deepEqual(upgraded.hooks.PreToolUse[0], other);
    assert.equal(upgraded.hooks.Notification.length, 1);
    assert.equal(await upgradeInstalledHooks(settingsPath), false, 'a complete installation is left alone');
  });
});

test('claude-hooks installer: upgrade never installs where the user has no CodeCLI hooks', async () => {
  await withTemp(async (settingsPath) => {
    assert.equal(await upgradeInstalledHooks(settingsPath), false);
    assert.equal(await exists(settingsPath), false);
    await writeFile(settingsPath, '{"model":"opus"}');
    assert.equal(await upgradeInstalledHooks(settingsPath), false);
    assert.equal(await readFile(settingsPath, 'utf8'), '{"model":"opus"}');
    await writeFile(settingsPath, '{ bad');
    assert.equal(await upgradeInstalledHooks(settingsPath), false);
  });
});

test('installerAddsUserPromptSubmit: install registers it, and an older install is upgraded to get it', async () => {
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    const entry = json.hooks.UserPromptSubmit[0];
    assert.equal(entry.hooks[0].async, true);
    assert.ok(entry.hooks[0].command.includes(MARKER));

    // An install from before the event existed: the others are there, this one is not.
    delete json.hooks.UserPromptSubmit;
    await writeFile(settingsPath, JSON.stringify(json, null, 2));
    assert.deepEqual(await getHookStatus(settingsPath), { installed: false });
    assert.equal(await upgradeInstalledHooks(settingsPath), true);
    assert.equal((await readJson(settingsPath)).hooks.UserPromptSubmit.length, 1);
    assert.deepEqual(await getHookStatus(settingsPath), { installed: true });
  });
});

test('claude-hooks installer: upgrade rewrites an installation whose PermissionRequest still waits only 600 s', async () => {
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    json.hooks.PermissionRequest[0].hooks[0].timeout = 600;
    await writeFile(settingsPath, JSON.stringify(json, null, 2));

    assert.equal(await upgradeInstalledHooks(settingsPath), true);
    assert.equal((await readJson(settingsPath)).hooks.PermissionRequest[0].hooks[0].timeout, 86_400);
    assert.equal(await upgradeInstalledHooks(settingsPath), false);
  });
});

test('claude-hooks installer: upgrade adds SessionStart to an installation made before it', async () => {
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath);
    const json = await readJson(settingsPath);
    delete json.hooks.SessionStart;
    await writeFile(settingsPath, JSON.stringify(json));

    assert.equal(await upgradeInstalledHooks(settingsPath), true);
    const upgraded = await readJson(settingsPath);
    assert.equal(upgraded.hooks.SessionStart.length, 1);
    assert.ok(upgraded.hooks.SessionStart[0].hooks[0].command.includes(MARKER));
  });
});

test('claude-hooks installer: CloudCLI\'s hook entries are never counted, changed or removed', async () => {
  await withTemp(async (settingsPath) => {
    const events = ['Notification', 'PermissionRequest', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionStart'];
    const cloudcli = (event: string) => ({
      matcher: '*',
      hooks: [{ type: 'command', command: `"node" "C:\\CloudCLI\\hook-cli.js" cloudcli-claude-hook`, timeout: event === 'PermissionRequest' ? 600 : 10 }],
    });
    const original = { hooks: Object.fromEntries(events.map((event) => [event, [cloudcli(event)]])) };
    await writeFile(settingsPath, JSON.stringify(original));

    // Only CloudCLI's hooks: CodeCLI's are not installed, and the upgrade at start writes nothing.
    assert.deepEqual(await getHookStatus(settingsPath), { installed: false });
    assert.equal(await upgradeInstalledHooks(settingsPath), false);
    assert.deepEqual(await readJson(settingsPath), original);

    await installHooks(settingsPath);
    const installed = await readJson(settingsPath);
    for (const event of events) {
      assert.deepEqual(installed.hooks[event][0], cloudcli(event), event);
      assert.equal(installed.hooks[event].length, 2, event);
      assert.ok(installed.hooks[event][1].hooks[0].command.includes(MARKER), event);
    }
    assert.equal(await upgradeInstalledHooks(settingsPath), false);

    await uninstallHooks(settingsPath);
    assert.deepEqual(await readJson(settingsPath), original);
  });
});

test('claude-hooks installer: upgrade replaces the cloudcli-claude-hook entries this app wrote before the rename, and only those', async () => {
  await withTemp(async (settingsPath) => {
    const hookCliPath = 'D:\\Claude\\CodeCLI\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js';
    // Same file, written with other slashes and case (Windows paths are case-insensitive).
    const ownLegacy = { matcher: '*', hooks: [{ type: 'command', command: '"C:\\node.exe" "d:/claude/codecli/dist-server/server/modules/claude-hooks/hook-cli.js" cloudcli-claude-hook', timeout: 10 }] };
    const otherFork = { matcher: '*', hooks: [{ type: 'command', command: '"C:\\node.exe" "D:\\Claude\\claudecodeui\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js" cloudcli-claude-hook', timeout: 10 }] };
    const user = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo hi' }] };
    await writeFile(settingsPath, JSON.stringify({ hooks: { Notification: [ownLegacy, otherFork], PreToolUse: [ownLegacy, user] } }));

    assert.equal(await upgradeInstalledHooks(settingsPath, { hookCliPath, fileExists: () => true }), true);
    const json = await readJson(settingsPath);
    const commands = (event: string) => json.hooks[event].flatMap((entry: any) => entry.hooks.map((hook: any) => hook.command));
    assert.deepEqual(json.hooks.Notification.slice(0, 1), [otherFork]);
    assert.deepEqual(json.hooks.PreToolUse.slice(0, 1), [user]);
    for (const event of ['Notification', 'PreToolUse', 'PermissionRequest']) {
      assert.equal(commands(event).filter((c: string) => c.includes('codecli-claude-hook')).length, 1, event);
      assert.equal(commands(event).some((c: string) => c.includes('d:/claude/codecli')), false, event);
    }
    assert.deepEqual(await getHookStatus(settingsPath), { installed: true });
    assert.equal(await upgradeInstalledHooks(settingsPath, { hookCliPath }), false, 'done once');
  });
});

test('claude-hooks installer: upgrade leaves cloudcli-claude-hook entries of another install alone', async () => {
  await withTemp(async (settingsPath) => {
    const hookCliPath = 'D:\\Claude\\CodeCLI\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js';
    const original = { hooks: { Notification: [{ matcher: '*', hooks: [{ type: 'command', command: '"node" "D:\\Claude\\claudecodeui\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js" cloudcli-claude-hook' }] }] } };
    await writeFile(settingsPath, JSON.stringify(original));
    assert.equal(await upgradeInstalledHooks(settingsPath, { hookCliPath, fileExists: () => true }), false);
    assert.deepEqual(await readJson(settingsPath), original);
  });
});

const NEW_HOOK_CLI = 'D:\\Claude\\CodeCLI\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js';
const OLD_HOOK_CLI = 'D:\\Vecchia\\CodeCLI\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js';
const CLOUDCLI_HOOK_CLI = 'C:\\CloudCLI\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js';
const onlyExisting = (...files: string[]) => (file: string) =>
  files.some((existing) => existing.replace(/\\/g, '/').toLowerCase() === file.replace(/\\/g, '/').toLowerCase());

test('claude-hooks installer: after a folder move the dead codecli-claude-hook entries are replaced by the new path', async () => {
  await withTemp(async (settingsPath) => {
    await installHooks(settingsPath, { hookCliPath: OLD_HOOK_CLI });
    const json0 = await readJson(settingsPath);
    const cloudcli = { matcher: '*', hooks: [{ type: 'command', command: `"node" "${CLOUDCLI_HOOK_CLI}" cloudcli-claude-hook`, timeout: 10 }] };
    json0.hooks.Notification.unshift(cloudcli);
    await writeFile(settingsPath, JSON.stringify(json0));

    const fileExists = onlyExisting(NEW_HOOK_CLI, CLOUDCLI_HOOK_CLI);
    assert.equal(await upgradeInstalledHooks(settingsPath, { hookCliPath: NEW_HOOK_CLI, fileExists }), true);
    const json = await readJson(settingsPath);
    const commands = (event: string) => json.hooks[event].flatMap((entry: any) => entry.hooks.map((hook: any) => hook.command));
    for (const event of ['Notification', 'PreToolUse', 'PermissionRequest']) {
      assert.equal(commands(event).filter((c: string) => c.includes(MARKER)).length, 1, event);
      assert.equal(commands(event).some((c: string) => c.includes('Vecchia')), false, event);
      assert.equal(commands(event).some((c: string) => c.includes('D:\\Claude\\CodeCLI')), true, event);
    }
    assert.deepEqual(json.hooks.Notification[0], cloudcli, 'una voce il cui file esiste non si tocca');
    assert.equal(await upgradeInstalledHooks(settingsPath, { hookCliPath: NEW_HOOK_CLI, fileExists }), false, 'done once');
  });
});

test('claude-hooks installer: dead cloudcli-claude-hook entries of a moved checkout are removed, live ones and other scripts stay', async () => {
  await withTemp(async (settingsPath) => {
    const entry = (command: string) => ({ matcher: '*', hooks: [{ type: 'command', command, timeout: 10 }] });
    const dead = entry(`"node" "${OLD_HOOK_CLI}" cloudcli-claude-hook`);
    const live = entry(`"node" "${CLOUDCLI_HOOK_CLI}" cloudcli-claude-hook`);
    const otherScript = entry('"node" "C:\\missing\\my-hook.js" cloudcli-claude-hook');
    await writeFile(settingsPath, JSON.stringify({ hooks: { Notification: [dead, live, otherScript], Stop: [dead] } }));

    const fileExists = onlyExisting(CLOUDCLI_HOOK_CLI);
    assert.equal(await upgradeInstalledHooks(settingsPath, { hookCliPath: NEW_HOOK_CLI, fileExists }), true);
    const json = await readJson(settingsPath);
    assert.deepEqual(json.hooks, { Notification: [live, otherScript] });
    assert.deepEqual(await getHookStatus(settingsPath), { installed: false }, 'CodeCLI hooks are not installed unasked');
  });
});
