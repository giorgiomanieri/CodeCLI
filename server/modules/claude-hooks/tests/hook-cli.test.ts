import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

import { isProcessAlive, runHook, type HookCliDependencies } from '../hook-cli.js';

// Set when the tests run in a session of CodeCLI: the hook would add it to every body.
delete process.env.CODECLI_APP_SESSION_ID;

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
  assert.equal(calls[0].timeoutMs, 86_390_000);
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

test('hook-cli: inside a CodeCLI or CloudCLI SDK run it prints nothing and calls no one', async () => {
  for (const env of [{ CODECLI_SDK_RUN: '1' }, { CLOUDCLI_SDK_RUN: '1' }]) {
    for (const input of [permission, notification]) {
      const calls: any[] = [];
      assert.equal(await runHook(input, deps({ decision: { behavior: 'allow' } }, calls), env), '');
      assert.equal(calls.length, 0);
    }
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

const preToolUse = JSON.stringify({
  hook_event_name: 'PreToolUse',
  session_id: 's',
  tool_name: 'Bash',
  tool_use_id: 'toolu_1',
  tool_input: { command: 'x'.repeat(10000) },
});
const postToolUse = JSON.stringify({
  hook_event_name: 'PostToolUse',
  session_id: 's',
  tool_name: 'Bash',
  tool_use_id: 'toolu_1',
  tool_input: { command: 'x' },
  tool_response: { stdout: 'y'.repeat(10000) },
});

test('hook-cli: tool-activity hooks post a trimmed body with a 1 s timeout and print nothing', async () => {
  for (const [input, event] of [[preToolUse, 'PreToolUse'], [postToolUse, 'PostToolUse']] as const) {
    const calls: any[] = [];
    // Even an answer that looks like a decision is never printed: these hooks only report.
    assert.equal(await runHook(input, deps({ decision: { behavior: 'allow' } }, calls)), '');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://127.0.0.1:3001/api/claude-hooks/tool-activity');
    assert.equal(calls[0].timeoutMs, 1000);
    assert.deepEqual(calls[0].body, { hook_event_name: event, session_id: 's', tool_name: 'Bash', tool_use_id: 'toolu_1' });
  }
  for (const event of ['PostToolUseFailure', 'Stop', 'StopFailure', 'SessionEnd', 'SessionStart']) {
    const calls: any[] = [];
    assert.equal(await runHook(JSON.stringify({ hook_event_name: event, session_id: 's' }), deps(null, calls)), '');
    assert.equal(calls[0].url, 'http://127.0.0.1:3001/api/claude-hooks/tool-activity');
  }
});

test('hook-cli: a SessionStart carries its source, so the server sees the id after a /clear', async () => {
  const calls: any[] = [];
  await runHook(JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', source: 'clear' }), deps(null, calls));
  assert.equal(calls[0].body.source, 'clear');
  assert.equal(calls[0].body.reason, undefined);
});

test('hook-cli: a Stop says whether Claude asked something, and never what', async () => {
  const asks = async (message?: string) => {
    const calls: any[] = [];
    await runHook(JSON.stringify({ hook_event_name: 'Stop', session_id: 's', last_assistant_message: message }), deps(null, calls));
    assert.ok(!JSON.stringify(calls[0].body).includes('Procedo'));
    return calls[0].body.asks;
  };
  assert.equal(await asks('Fatto. Procedo?'), true);
  assert.equal(await asks('Procedo?\n- con A\n- con B'), true);
  assert.equal(await asks('Procedo. Guarda `a ? b : c` e https://example.com/?q=1'), false);
  assert.equal(await asks(`Procedo?${' Poi ho finito.'.repeat(100)}`), false);
  assert.equal(await asks(), false);
});

test('hook-cli: a SessionEnd carries its reason, so the server knows a /clear', async () => {
  const calls: any[] = [];
  await runHook(JSON.stringify({ hook_event_name: 'SessionEnd', session_id: 's', reason: 'clear' }), deps(null, calls));
  assert.equal(calls[0].body.reason, 'clear');
});

test('hook-cli: tool-activity hooks print nothing when the server is off, slow or the run is CloudCLI\'s own', async () => {
  assert.equal(await runHook(preToolUse, deps(new Error('The operation was aborted due to timeout'))), '');
  assert.equal(await runHook(preToolUse, { ...deps(null), readDescriptor: async () => null }), '');
  const calls: any[] = [];
  assert.equal(await runHook(preToolUse, deps(null, calls), { CODECLI_SDK_RUN: '1' }), '');
  assert.equal(calls.length, 0);
});

test('hook-cli: hookCliEmitsUpdatedInput (an allow with the answered tool input)', async () => {
  const updatedInput = { questions: [{ question: 'Colore?', options: [{ label: 'Verde' }] }], answers: { 'Colore?': 'Verde' } };
  const out = await runHook(permission, deps({ decision: { behavior: 'allow', updatedInput } }));
  assert.deepEqual(JSON.parse(out), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput } },
  });
  // Anything but an object is left out: a plain allow.
  assert.equal(await runHook(permission, deps({ decision: { behavior: 'allow', updatedInput: 'x' } })), ALLOW);
});

test('hook-cli: every hook carries the app session id of its terminal, when the app set one', async () => {
  const env = { CODECLI_APP_SESSION_ID: 'app-1' };
  for (const input of [permission, notification, preToolUse]) {
    const calls: any[] = [];
    await runHook(input, deps(null, calls), env);
    assert.equal(calls[0].body.app_session_id, 'app-1', input);
  }
  const calls: any[] = [];
  await runHook(permission, deps(null, calls), {});
  assert.equal('app_session_id' in calls[0].body, false);
});

test('hook-cli: CloudCLI\'s app session id is not sent: it names a CloudCLI session', async () => {
  const calls: any[] = [];
  await runHook(permission, deps(null, calls), { CLOUDCLI_APP_SESSION_ID: 'cloudcli-app-1' });
  assert.equal('app_session_id' in calls[0].body, false);
});

test('hook-cli: an allow that adds permission rules prints them as updatedPermissions', async () => {
  const updatedPermissions = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }];
  const out = await runHook(permission, deps({ decision: { behavior: 'allow', updatedPermissions } }));
  assert.deepEqual(JSON.parse(out), {
    hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedPermissions } },
  });
});
