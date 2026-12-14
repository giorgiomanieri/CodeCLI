import assert from 'node:assert/strict';
import test from 'node:test';

import { spawn } from 'node:child_process';

import { isProcessAlive, runHook, type HookCliDependencies } from '../hook-cli.js';

const descriptor = { port: 3001, token: 't'.repeat(64) };
const ALLOW = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}';
const DENY = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"Negato dall\'utente dalla chat"}}}';

function deps(answer: unknown, calls: Array<{ url: string; body: unknown; token: string; timeoutMs: number }> = []): HookCliDependencies {
  return {
    readDescriptor: async () => descriptor,
    post: async (url, body, token, timeoutMs) => {
      calls.push({ url, body, token, timeoutMs });
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

const notification = JSON.stringify({ hook_event_name: 'Notification', session_id: 's', message: 'm', notification_type: 'permission_prompt' });
const permission = JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: 's', tool_name: 'Bash', tool_input: { command: 'x' } });

test('hook-cli: Notification posts with a 2 s timeout and prints nothing', async () => {
  const calls: any[] = [];
  assert.equal(await runHook(notification, deps(null, calls)), '');
  assert.equal(calls[0].url, 'http://127.0.0.1:3001/api/claude-hooks/notification');
  assert.equal(calls[0].timeoutMs, 2000);
  assert.equal(calls[0].token, descriptor.token);
  assert.deepEqual(calls[0].body, JSON.parse(notification));
});

test('hook-cli: PermissionRequest allow prints the allow decision', async () => {
  const calls: any[] = [];
  assert.equal(await runHook(permission, deps({ decision: { behavior: 'allow' } }, calls)), ALLOW);
  assert.equal(calls[0].url, 'http://127.0.0.1:3001/api/claude-hooks/permission-request');
  assert.equal(calls[0].timeoutMs, 590000);
});

test('hook-cli: PermissionRequest deny prints the deny decision with its message', async () => {
  const out = await runHook(permission, deps({ decision: { behavior: 'deny', message: "Negato dall'utente dalla chat" } }));
  assert.equal(out, DENY);
});

test('hook-cli: a descriptor whose server process is gone is ignored without calling it', async () => {
  const calls: any[] = [];
  const dead: HookCliDependencies = {
    ...deps({ decision: { behavior: 'allow' } }, calls),
    readDescriptor: async () => ({ ...descriptor, pid: 4242 }),
    isProcessAlive: (pid) => pid !== 4242,
  };
  assert.equal(await runHook(permission, dead), '');
  assert.equal(await runHook(notification, dead), '');
  assert.equal(calls.length, 0);

  const alive: HookCliDependencies = { ...dead, isProcessAlive: () => true };
  assert.equal(await runHook(permission, alive), ALLOW);
  assert.equal(calls.length, 1);
});

test('hook-cli: isProcessAlive knows this process and a process that has exited', async () => {
  assert.equal(isProcessAlive(process.pid), true);
  const child = spawn(process.execPath, ['-e', '']);
  const pid = child.pid!;
  await new Promise((r) => child.once('exit', r));
  assert.equal(isProcessAlive(pid), false);
});

test('hook-cli: inside a CloudCLI SDK run it prints nothing and calls no one', async () => {
  for (const input of [permission, notification]) {
    const calls: any[] = [];
    assert.equal(await runHook(input, deps({ decision: { behavior: 'allow' } }, calls), { CLOUDCLI_SDK_RUN: '1' }), '');
    assert.equal(calls.length, 0);
  }
});

test('hook-cli: no decision, no server, network error, bad stdin or other events print nothing', async () => {
  assert.equal(await runHook(permission, deps({ decision: null })), '');
  assert.equal(await runHook(permission, deps(new Error('ECONNREFUSED'))), '');
  assert.equal(await runHook(permission, { ...deps(null), readDescriptor: async () => null }), '');
  assert.equal(await runHook('not json', deps({ decision: { behavior: 'allow' } })), '');
  assert.equal(await runHook(JSON.stringify({ hook_event_name: 'Stop' }), deps({ decision: { behavior: 'allow' } })), '');
  assert.equal(await runHook(permission, deps({ decision: { behavior: 'maybe' } })), '');
});
