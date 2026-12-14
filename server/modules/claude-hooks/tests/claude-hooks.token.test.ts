import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { removeClaudeHooksDescriptor, writeClaudeHooksDescriptor } from '../claude-hooks.token.js';

async function tempDescriptor(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'claude-hooks-token-'));
  return path.join(dir, 'claude-hooks.json');
}

const exists = (file: string) => fs.access(file).then(() => true, () => false);

test('claude-hooks descriptor: it names the port, the token and this process', async () => {
  const file = await tempDescriptor();
  await writeClaudeHooksDescriptor(3001, { path: file, token: 'tok' });
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { port: 3001, token: 'tok', pid: process.pid });
});

test('claude-hooks descriptor: shutdown removes it while it still names this port and process', async () => {
  const file = await tempDescriptor();
  await writeClaudeHooksDescriptor(3001, { path: file, token: 'tok' });
  assert.equal(await removeClaudeHooksDescriptor(3001, { path: file }), true);
  assert.equal(await exists(file), false);
});

test('claude-hooks descriptor: shutdown leaves one another server wrote since', async () => {
  const file = await tempDescriptor();
  await writeClaudeHooksDescriptor(3001, { path: file, token: 'tok', pid: process.pid + 1 });
  assert.equal(await removeClaudeHooksDescriptor(3001, { path: file }), false);
  await writeClaudeHooksDescriptor(3002, { path: file, token: 'tok' });
  assert.equal(await removeClaudeHooksDescriptor(3001, { path: file }), false);
  assert.equal(await exists(file), true);
});

test('claude-hooks descriptor: removing a missing or broken file does not throw', async () => {
  const file = await tempDescriptor();
  assert.equal(await removeClaudeHooksDescriptor(3001, { path: file }), false);
  await fs.writeFile(file, 'not json');
  assert.equal(await removeClaudeHooksDescriptor(3001, { path: file }), false);
});
