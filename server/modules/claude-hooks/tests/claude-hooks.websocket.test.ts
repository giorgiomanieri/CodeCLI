import assert from 'node:assert/strict';
import test from 'node:test';

import { createClaudeHooksRegistry, type WatcherClient } from '../claude-hooks.registry.js';
import { handleHookPermissionResponse, handleTerminalHooksWatch } from '../claude-hooks.websocket.js';

function fakeClient(): WatcherClient & { sent: any[] } {
  const sent: any[] = [];
  return { sent, readyState: 1, send(data: string) { sent.push(JSON.parse(data)); } };
}

test('claude-hooks ws: terminal-hooks.watch sets and clears the watched session', () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  handleTerminalHooksWatch(registry, client, { sessionId: 'app-1' });
  assert.equal(registry.hasWatcher('app-1'), true);
  handleTerminalHooksWatch(registry, client, { sessionId: null });
  assert.equal(registry.hasWatcher('app-1'), false);
});

test('claude-hooks ws: a watch from a subagent view still gets the cards but does not count as someone looking at the session', () => {
  const registry = createClaudeHooksRegistry();
  const client = fakeClient();
  handleTerminalHooksWatch(registry, client, { sessionId: 'app-1', viewingSubagent: true });
  assert.equal(registry.hasWatcher('app-1'), true);
  assert.equal(registry.isAttended('app-1'), false);
  handleTerminalHooksWatch(registry, client, { sessionId: 'app-1' });
  assert.equal(registry.isAttended('app-1'), true);
  handleTerminalHooksWatch(registry, client, { sessionId: null });
  assert.equal(registry.isAttended('app-1'), false);
});

test('claude-hooks ws: allow, deny and deferToTerminal map to hook decisions', async () => {
  const registry = createClaudeHooksRegistry();
  const cases: Array<[Record<string, unknown>, unknown]> = [
    [{ allow: true }, { behavior: 'allow' }],
    [{ allow: false }, { behavior: 'deny', message: "Negato dall'utente dalla chat" }],
    [{ allow: false, deferToTerminal: true }, null],
  ];
  for (const [fields, expected] of cases) {
    const { requestId, decision } = registry.openPermission({ sessionId: 'app-1', toolName: 'Bash', input: {} });
    assert.equal(handleHookPermissionResponse(registry, { requestId, ...fields }), true);
    assert.deepEqual(await decision, expected);
  }
});

test('claude-hooks ws: an answer tells every watcher once, a second answer is ignored', () => {
  const registry = createClaudeHooksRegistry();
  const a = fakeClient();
  const b = fakeClient();
  registry.watchSession(a, 'app-1');
  registry.watchSession(b, 'app-1');
  const { requestId } = registry.openPermission({ sessionId: 'app-1', toolName: 'Bash', input: {} });
  handleHookPermissionResponse(registry, { requestId, allow: true });
  handleHookPermissionResponse(registry, { requestId, allow: false });
  for (const client of [a, b]) {
    assert.deepEqual(client.sent, [{ kind: 'permission_resolved', sessionId: 'app-1', requestId }]);
  }
});

test('claude-hooks ws: a client that comes back learns which questions are still open', () => {
  const registry = createClaudeHooksRegistry();
  const answered = registry.openPermission({ sessionId: 'app-1', toolName: 'AskUserQuestion', input: {} });
  const open = registry.openPermission({ sessionId: 'app-1', toolName: 'Bash', input: {} });
  registry.openPermission({ sessionId: 'app-2', toolName: 'Bash', input: {} });
  handleHookPermissionResponse(registry, { requestId: answered.requestId, allow: true });
  const phone = fakeClient();
  handleTerminalHooksWatch(registry, phone, { sessionId: 'app-1' });
  assert.deepEqual(
    phone.sent.filter((event) => event.kind === 'open_permissions'),
    [{ kind: 'open_permissions', sessionId: 'app-1', requestIds: [open.requestId] }],
  );
});

test('claude-hooks ws: ids it does not own are left to the chat runtime', () => {
  const registry = createClaudeHooksRegistry();
  assert.equal(handleHookPermissionResponse(registry, { requestId: 'perm_1', allow: true }), false);
});

test('claude-hooks ws: permissionResponseForwardsUpdatedInput, and a deny carries the user text', async () => {
  const registry = createClaudeHooksRegistry();
  const updatedInput = { questions: [{ question: 'Colore?' }], answers: { 'Colore?': 'Verde' } };
  const cases: Array<[Record<string, unknown>, unknown]> = [
    [{ allow: true, updatedInput }, { behavior: 'allow', updatedInput }],
    // Only an object is a tool input: anything else is a plain allow.
    [{ allow: true, updatedInput: 'nope' }, { behavior: 'allow' }],
    [{ allow: true, updatedInput: ['a'] }, { behavior: 'allow' }],
    [{ allow: false, message: 'Aggiungi i test al piano' }, { behavior: 'deny', message: 'Aggiungi i test al piano' }],
    [{ allow: false, message: '   ' }, { behavior: 'deny', message: "Negato dall'utente dalla chat" }],
  ];
  for (const [fields, expected] of cases) {
    const { requestId, decision } = registry.openPermission({ sessionId: 'app-1', toolName: 'AskUserQuestion', input: {} });
    assert.equal(handleHookPermissionResponse(registry, { requestId, ...fields }), true);
    assert.deepEqual(await decision, expected);
  }
});

test('claude-hooks ws: secondAnswerIsIgnored (resolvePermission is false, no second permission_resolved)', async () => {
  const registry = createClaudeHooksRegistry();
  const phone = fakeClient();
  const pc = fakeClient();
  registry.watchSession(phone, 'app-1');
  registry.watchSession(pc, 'app-1');
  const { requestId, decision } = registry.openPermission({ sessionId: 'app-1', toolName: 'ExitPlanMode', input: { plan: 'x' } });
  phone.sent.length = 0;
  pc.sent.length = 0;
  handleHookPermissionResponse(registry, { requestId, allow: true, updatedInput: { plan: 'x' } });
  assert.equal(registry.resolvePermission(requestId, { behavior: 'deny', message: 'late' }), false);
  handleHookPermissionResponse(registry, { requestId, allow: false, message: 'late' });
  assert.deepEqual(await decision, { behavior: 'allow', updatedInput: { plan: 'x' } });
  for (const client of [phone, pc]) {
    assert.deepEqual(client.sent, [{ kind: 'permission_resolved', sessionId: 'app-1', requestId }]);
  }
});

test('claude-hooks ws: "Consenti sempre" allows and adds the rules Claude Code suggested, kept in the project', async () => {
  const registry = createClaudeHooksRegistry();
  const suggestions = [
    { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' },
    // Never the user's own settings file: the rule goes to the project's local settings.
    { type: 'addRules', rules: [{ toolName: 'Read' }], behavior: 'allow', destination: 'userSettings' },
  ];
  const { requestId, decision } = registry.openPermission({
    sessionId: 'app-1', toolName: 'Bash', input: { command: 'npm test' }, permissionSuggestions: suggestions,
  });
  assert.equal(handleHookPermissionResponse(registry, { requestId, allow: true, alwaysAllow: true }), true);
  assert.deepEqual(await decision, {
    behavior: 'allow',
    updatedPermissions: [
      suggestions[0],
      { ...suggestions[1], destination: 'localSettings' },
    ],
  });
});

test('claude-hooks ws: "Consenti sempre" without suggestions adds a rule for the tool, or for the exact command', async () => {
  const registry = createClaudeHooksRegistry();
  const cases: Array<[string, unknown, unknown]> = [
    ['Write', { file_path: 'a.txt' }, [{ type: 'addRules', rules: [{ toolName: 'Write' }], behavior: 'allow', destination: 'localSettings' }]],
    ['Bash', { command: 'git status' }, [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'git status' }], behavior: 'allow', destination: 'localSettings' }]],
  ];
  for (const [toolName, input, rules] of cases) {
    const { requestId, decision } = registry.openPermission({ sessionId: 'app-1', toolName, input });
    handleHookPermissionResponse(registry, { requestId, allow: true, alwaysAllow: true });
    assert.deepEqual(await decision, { behavior: 'allow', updatedPermissions: rules });
  }
});

test('claude-hooks ws: "Consenti sempre" on the Bash mkdir suggestions of Q4 never switches mode and adds a lasting rule instead', async () => {
  const registry = createClaudeHooksRegistry();
  // Exactly what Claude Code sent for `mkdir` in the Q4 run: nothing that lasts, and a mode switch.
  const suggestions = [
    { type: 'addDirectories', directories: ['C:\\work\\proj-bash-manual'], destination: 'session' },
    { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
  ];
  const { requestId, decision } = registry.openPermission({
    sessionId: 'app-1', toolName: 'Bash', input: { command: 'mkdir x' }, permissionSuggestions: suggestions,
  });
  handleHookPermissionResponse(registry, { requestId, allow: true, alwaysAllow: true });
  assert.deepEqual(await decision, {
    behavior: 'allow',
    updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'mkdir x' }], behavior: 'allow', destination: 'localSettings' }],
  });
});

test('claude-hooks ws: "Consenti sempre" keeps only lasting addRules suggestions, never setMode or session ones', async () => {
  const registry = createClaudeHooksRegistry();
  const lasting = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'projectSettings' };
  const suggestions = [
    lasting,
    { type: 'addRules', rules: [{ toolName: 'Read' }], behavior: 'allow', destination: 'session' },
    { type: 'setMode', mode: 'acceptEdits', destination: 'localSettings' },
    { type: 'addDirectories', directories: ['/tmp'], destination: 'localSettings' },
  ];
  const { requestId, decision } = registry.openPermission({
    sessionId: 'app-1', toolName: 'Bash', input: { command: 'npm test' }, permissionSuggestions: suggestions,
  });
  handleHookPermissionResponse(registry, { requestId, allow: true, alwaysAllow: true });
  assert.deepEqual(await decision, { behavior: 'allow', updatedPermissions: [lasting] });
});
