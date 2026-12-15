import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createCodeModeComparisonService, createWaitTracker } from '../code-mode-comparison.service.js';

const result = (tokens: number) => JSON.stringify({
  total_cost_usd: tokens / 1000, duration_ms: 5, num_turns: 2, result: 'done', is_error: false, permission_denials: [],
  modelUsage: {
    main: { inputTokens: 1, outputTokens: tokens, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 },
    helper: { inputTokens: 1, outputTokens: 1 },
  },
});

async function withFolder(run: (folder: string) => Promise<void>) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'codecli-comparison-test-'));
  try {
    await run(folder);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

async function finished(service: ReturnType<typeof createCodeModeComparisonService>) {
  while (service.get()?.status === 'running') await new Promise((resolve) => setTimeout(resolve, 20));
  return service.get();
}

const serviceOver = (folder: string, runTask: Parameters<typeof createCodeModeComparisonService>[0]['runTask']) =>
  createCodeModeComparisonService({ runTask, getProjectPath: (id) => (id === 'p' ? folder : null) });

test('a task runs once each way on copies that hold uncommitted work, and the project stays as it was', () => withFolder(async (folder) => {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: folder });
  git('init', '-q');
  await fs.writeFile(path.join(folder, '.gitignore'), 'ignored.txt\n');
  await fs.writeFile(path.join(folder, 'a.txt'), 'one\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  // A filter that would fail if the copies used it.
  await fs.writeFile(path.join(folder, '.gitattributes'), '*.txt text eol=crlf\n*.txt working-tree-encoding=UTF-16\n');
  await fs.writeFile(path.join(folder, 'a.txt'), 'two\n');
  await fs.writeFile(path.join(folder, 'ignored.txt'), 'x');

  const seen: string[] = [];
  const service = serviceOver(folder, async ({ cwd, codeMode }) => {
    seen.push(cwd);
    assert.equal(await fs.readFile(path.join(cwd, 'a.txt'), 'utf8'), 'two\n');
    await assert.rejects(fs.access(path.join(cwd, 'ignored.txt')));
    await fs.writeFile(path.join(cwd, 'a.txt'), 'two\nthree\n');
    return result(codeMode ? 10 : 20);
  });
  service.startTask({ projectId: 'p', task: 'do it' });
  assert.throws(() => service.startTask({ projectId: 'p', task: 'again' }), { code: 'COMPARISON_RUNNING' });
  const comparison = await finished(service);

  assert.equal(comparison?.error, null);
  assert.deepEqual(comparison?.sides.map((side) => [side?.outputTokens, side?.inputTokens]), [[21, 2], [11, 2]]);
  assert.deepEqual(comparison?.sides[0]?.files, [{ path: 'a.txt', added: 1, removed: 0 }]);
  assert.equal(await fs.readFile(path.join(folder, 'a.txt'), 'utf8'), 'two\n');
  for (const copy of seen) await assert.rejects(fs.access(copy));
}));

test('a folder without git is copied too, and a stop ends both runs', () => withFolder(async (folder) => {
  await fs.mkdir(path.join(folder, 'node_modules'));
  await fs.writeFile(path.join(folder, 'node_modules', 'x'), 'x');
  await fs.writeFile(path.join(folder, 'a.txt'), 'one');
  let started = 0;
  const service = serviceOver(folder, async ({ cwd, signal }) => {
    assert.deepEqual((await fs.readdir(cwd)).sort(), ['.git', 'a.txt']);
    started += 1;
    if (started === 2) service.cancel();
    return new Promise((_resolve, reject) => {
      if (signal.aborted) reject(new Error('stopped'));
      signal.addEventListener('abort', () => reject(new Error('stopped')));
    });
  });
  service.startTask({ projectId: 'p', task: 'do it' });
  assert.equal((await finished(service))?.status, 'cancelled');
}));

test('the home folder, or one that holds it, is refused before anything is copied', () => {
  for (const folder of [os.homedir(), path.dirname(os.homedir()), path.parse(os.homedir()).root]) {
    const service = serviceOver(folder, async () => result(1));
    assert.throws(() => service.startTask({ projectId: 'p', task: 'do it' }), { code: 'COMPARISON_FOLDER_TOO_BROAD' });
    assert.equal(service.get(), null);
  }
});

test('a task that names the original folder is refused', () => withFolder(async (folder) => {
  const service = serviceOver(folder, async () => result(1));
  assert.throws(() => service.startTask({ projectId: 'p', task: `fix ${folder.toUpperCase()}/a.txt` }), { code: 'COMPARISON_ABSOLUTE_PATH' });
  assert.throws(() => service.startTask({ projectId: 'other', task: 'x' }), { code: 'PROJECT_NOT_FOUND' });
}));

test('a project over the limit is copied without its large files, and says so', () => withFolder(async (folder) => {
  await fs.writeFile(path.join(folder, 'code.ts'), 'one');
  await fs.writeFile(path.join(folder, 'film.mp4'), Buffer.alloc(2 * 1024 * 1024));
  const notes: string[] = [];
  const service = createCodeModeComparisonService({
    maxCopyBytes: 1024 * 1024,
    getProjectPath: () => folder,
    runTask: async ({ cwd, note }) => {
      notes.push(note);
      assert.deepEqual((await fs.readdir(cwd)).sort(), ['.git', 'code.ts']);
      return result(1);
    },
  });
  service.startTask({ projectId: 'p', task: 'do it' });
  const comparison = await finished(service);
  assert.equal(comparison?.status, 'done', comparison?.error ?? '');
  assert.deepEqual(comparison?.copy, { files: 1, leftOut: 1, leftOutBytes: 2 * 1024 * 1024 });
  assert.equal(notes.length, 2);
  assert.match(notes[0], /over 1 MB/);
}));

test('the longest wait names the tool that was waited for', () => {
  let time = 0;
  const tracker = createWaitTracker(() => time);
  const at = (ms: number, event: object) => {
    time = ms;
    tracker.onLine(JSON.stringify(event));
  };
  at(2000, { type: 'assistant', message: { content: [{ type: 'tool_use', id: '1', name: 'Poll' }] } });
  at(100_000, { type: 'system' });
  at(242_000, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '1' }] } });
  tracker.onLine('not json');
  at(250_000, { type: 'result' });
  assert.deepEqual(tracker.longest(), { ms: 240_000, tools: ['Poll'] });
});
