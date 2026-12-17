import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { countScriptOperations, createCodeModeUsageService } from '../code-mode-usage.service.js';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const DAY = 86_400_000;

type Row = { id: string; at?: number; usage?: Record<string, number>; content?: unknown[] };

const line = ({ id, at = NOW - DAY, usage, content = [] }: Row) => JSON.stringify({
  type: 'assistant',
  timestamp: new Date(at).toISOString(),
  message: { id, content, ...(usage ? { usage } : {}) },
});
const usage = (input: number, output: number, cacheRead: number, cacheWrite: number) =>
  ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite });
const repl = (code: string) => ({ type: 'tool_use', name: 'REPL', input: { code } });
const THREE_OPERATIONS = "await $\`ls\`; const a = await file('a').text(); await edit('a', 'b', 'c');";

async function withProjects(run: (root: string, reads: string[]) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'code-mode-usage-'));
  const reads: string[] = [];
  try {
    await run(root, reads);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const service = (root: string, reads: string[] = []) => createCodeModeUsageService({
  projectsDir: () => root,
  now: () => NOW,
  readFile: async (filePath) => { reads.push(path.basename(filePath)); return readFile(filePath, 'utf8'); },
});

async function session(root: string, name: string, rows: (Row | string)[], subagents: (Row | string)[] = []) {
  await mkdir(path.join(root, 'project'), { recursive: true });
  await writeFile(path.join(root, 'project', `${name}.jsonl`), rows.map((row) => (typeof row === 'string' ? row : line(row))).join('\n'));
  if (subagents.length) {
    await mkdir(path.join(root, 'project', name, 'subagents'), { recursive: true });
    await writeFile(path.join(root, 'project', name, 'subagents', 'agent-1.jsonl'), subagents.map((row) => (typeof row === 'string' ? row : line(row))).join('\n'));
  }
}

test('each operation of a script counts once', () => {
  assert.equal(countScriptOperations(THREE_OPERATIONS), 3);
  assert.equal(countScriptOperations("await Promise.all([$('a'), tools.Grep({}), write('x', 'y'), searchTools('q'), describeTool('t')])"), 5);
  assert.equal(countScriptOperations('const total = 1 + 2;'), 0);
});

test('a session with scripts is Code Mode, and each extra operation would have been one more pass over the context', async () => {
  await withProjects(async (root) => {
    await session(root, 'code', [{ id: 'm1', usage: usage(100, 50, 800, 100), content: [repl(THREE_OPERATIONS)] }]);
    await session(root, 'plain', [{ id: 'm2', usage: usage(10, 20, 30, 40), content: [{ type: 'tool_use', name: 'Bash', input: {} }] }]);
    const summary = await service(root).summary();
    assert.deepEqual(summary.codeMode, { sessions: 1, tokens: { input: 100, output: 50, cacheRead: 800, cacheWrite: 100 }, classicEstimate: 1050 + 2 * 1200 });
    assert.deepEqual(summary.classic, { sessions: 1, tokens: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 } });
    assert.equal(summary.days, 30);
  });
});

test('a response split over rows counts its last row once, also when a subagent file repeats it', async () => {
  await withProjects(async (root) => {
    await session(root, 'code', [
      { id: 'm1', usage: usage(1, 1, 1, 1), content: [{ type: 'text', text: 'hi' }] },
      { id: 'm1', usage: usage(100, 50, 800, 100), content: [repl(THREE_OPERATIONS)] },
    ], [{ id: 'm1', usage: usage(100, 50, 800, 100) }, { id: 's1', usage: usage(5, 5, 5, 5) }]);
    const { codeMode } = await service(root).summary();
    assert.deepEqual(codeMode.tokens, { input: 105, output: 55, cacheRead: 805, cacheWrite: 105 });
    assert.equal(codeMode.classicEstimate, 1070 + 2 * 1200);
  });
});

test('old rows, rows without usage and broken lines are left out', async () => {
  await withProjects(async (root) => {
    await session(root, 'plain', [
      { id: 'old', at: NOW - 31 * DAY, usage: usage(1000, 0, 0, 0) },
      { id: 'none' },
      '{not json',
      { id: 'm1', usage: usage(1, 2, 3, 4) },
    ]);
    const summary = await service(root).summary();
    assert.deepEqual(summary.classic.tokens, { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 });
    assert.equal(summary.codeMode.sessions, 0);
  });
});

test('only a file that changed is read again', async () => {
  await withProjects(async (root, reads) => {
    await session(root, 'a', [{ id: 'a1', usage: usage(1, 0, 0, 0) }]);
    await session(root, 'b', [{ id: 'b1', usage: usage(1, 0, 0, 0) }]);
    const usageService = service(root, reads);
    await usageService.summary();
    await appendFile(path.join(root, 'project', 'b.jsonl'), `\n${line({ id: 'b2', usage: usage(2, 0, 0, 0) })}`);
    const summary = await usageService.summary();
    assert.deepEqual(reads.sort(), ['a.jsonl', 'b.jsonl', 'b.jsonl']);
    assert.equal(summary.classic.tokens.input, 4);
  });
});
