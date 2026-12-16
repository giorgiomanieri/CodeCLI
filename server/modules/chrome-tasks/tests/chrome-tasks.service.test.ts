import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createChromeTasksService } from '../chrome-tasks.service.js';

/** Stands in for Claude Code: what it does depends on the brief it reads from stdin. */
const HELPER = `
let brief = '';
process.stdin.on('data', (chunk) => { brief += chunk; }).on('end', () => {
  if (brief.includes('HANG')) return setInterval(() => {}, 1000);
  if (brief.includes('CRASH')) { console.error('no login'); process.exit(1); }
  console.log(JSON.stringify({ type: 'system' }));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Title: Prova' }));
});`;

type Setup = {
  tasks: ReturnType<typeof createChromeTasksService>;
  launches: Array<{ args: string[]; cwd: string }>;
  announced: () => number;
};

async function withTasks(run: (setup: Setup) => Promise<void>, enabled = true): Promise<void> {
  const rootFolder = await mkdtemp(path.join(os.tmpdir(), 'chrome-tasks-'));
  const launches: Setup['launches'] = [];
  let isEnabled = enabled;
  let announcements = 0;
  const tasks = createChromeTasksService({
    rootFolder,
    resultWaitMs: 5_000,
    isEnabled: () => isEnabled,
    saveEnabled: (value) => { isEnabled = value; },
    getProjectPath: (id) => (id ? os.tmpdir() : null),
    announce: () => { announcements += 1; },
    spawnClaude: (args, cwd) => {
      launches.push({ args, cwd });
      return spawn(process.execPath, ['-e', HELPER], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    },
  });
  try {
    await run({ tasks, launches, announced: () => announcements });
  } finally {
    await tasks.stopAll();
    await rm(rootFolder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const codeOf = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

test('a task runs in a helper with Chrome and brings its report and its log back', () => withTasks(async ({ tasks, launches, announced }) => {
  const started = tasks.start({ sessionId: 's1', task: 'Read the title' });
  assert.equal(started.status, 'running');
  assert.deepEqual(tasks.listRunning().map((task) => task.sessionId), ['s1']);

  const result = await tasks.result(started.taskId, 's1');
  assert.equal(result.status, 'done');
  assert.equal(result.report, 'Title: Prova');
  assert.ok(launches[0].args.includes('--chrome') && launches[0].args.includes('--no-session-persistence'));
  assert.ok(!launches[0].args.some((arg) => arg.includes('Read the title')), 'the brief is not on the command line');
  assert.match(await readFile(result.log, 'utf8'), /Title: Prova/);
  assert.equal(announced(), 2);
  assert.deepEqual(tasks.listRunning(), []);
}));

test('while it is turned off nothing starts, and the agent is told where the switch is', () => withTasks(async ({ tasks, launches }) => {
  assert.throws(() => tasks.start({ sessionId: 's1', task: 'x' }), /Settings > Browser/);
  assert.equal(launches.length, 0);
}, false));

test('a helper that fails says why', () => withTasks(async ({ tasks }) => {
  const { taskId } = tasks.start({ sessionId: 's1', task: 'CRASH' });
  const result = await tasks.result(taskId, 's1');
  assert.equal(result.status, 'failed');
  assert.equal(result.report, 'no login');
}));

test('the person stops a task, and another session can neither read nor stop it', () => withTasks(async ({ tasks }) => {
  const { taskId } = tasks.start({ sessionId: 's1', task: 'HANG' });
  await assert.rejects(tasks.result(taskId, 's2'), codeOf('CHROME_TASK_NOT_YOURS'));
  await assert.rejects(tasks.stopOwn(taskId, 's2'), codeOf('CHROME_TASK_NOT_YOURS'));

  const waiting = tasks.result(taskId, 's1');
  await tasks.stopByUser(taskId);
  const result = await waiting;
  assert.equal(result.status, 'stopped');
  assert.match(String(result.report), /user stopped/);
}));

test('turning it off stops what is running', () => withTasks(async ({ tasks }) => {
  const { taskId } = tasks.start({ sessionId: 's1', task: 'HANG' });
  await tasks.setEnabled(false);
  assert.equal((await tasks.result(taskId, 's1')).status, 'stopped');
}));

test('no more than three tasks share the Chrome', () => withTasks(async ({ tasks }) => {
  for (let i = 0; i < 3; i += 1) tasks.start({ sessionId: 's1', task: 'HANG' });
  assert.throws(() => tasks.start({ sessionId: 's1', task: 'HANG' }), codeOf('CHROME_TASKS_BUSY'));
}));
