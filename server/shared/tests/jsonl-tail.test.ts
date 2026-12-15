import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readJsonlTail } from '../jsonl-tail.js';

async function withFile(run: (file: string) => Promise<void>) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'jsonl-tail-'));
  try {
    await run(path.join(folder, 'a.jsonl'));
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

test('a second read returns only what the file gained, and a half-written line when it is whole', () => withFile(async (file) => {
  await fs.writeFile(file, 'uno\ndué\ntr');
  const first = await readJsonlTail(file);
  assert.deepEqual([first.appended, first.lines, first.partial], [false, ['uno', 'dué'], 'tr']);

  await fs.appendFile(file, 'e\nquattro\n');
  const second = await readJsonlTail(file, first.state);
  assert.deepEqual([second.appended, second.lines, second.partial], [true, ['tre', 'quattro'], '']);

  const third = await readJsonlTail(file, second.state);
  assert.deepEqual([third.appended, third.lines], [true, []]);
}));

test('a file that was rewritten or cut is read whole again', () => withFile(async (file) => {
  await fs.writeFile(file, 'uno\ndue\n');
  const { state } = await readJsonlTail(file);
  await fs.writeFile(file, 'altro\ncontenuto\npiù lungo\n');
  assert.deepEqual((await readJsonlTail(file, state)).lines, ['altro', 'contenuto', 'più lungo']);
  await fs.writeFile(file, 'uno\n');
  const cut = await readJsonlTail(file, state);
  assert.deepEqual([cut.appended, cut.lines], [false, ['uno']]);
}));

test('a line longer than one read is put back together', () => withFile(async (file) => {
  const long = 'è'.repeat(5 * 1024 * 1024);
  await fs.writeFile(file, `a\n${long}\nb\n`);
  const { lines } = await readJsonlTail(file);
  assert.equal(lines.length, 3);
  assert.equal(lines[1] === long, true);
}));
