import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { startPluginServer, stopPluginServer } from '@/modules/plugins/plugin-process.service.js';

/** Starts a plugin that writes down the PATH it was given, and returns its folders. */
async function pathSeenByPlugin(name: string, findCodexFolder: () => string | null): Promise<string[]> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'plugin-path-'));
  try {
    await writeFile(path.join(directory, 'server.cjs'), [
      "require('node:fs').writeFileSync('path.txt', process.env.PATH);",
      "console.log(JSON.stringify({ ready: true, port: 1 }));",
      'setInterval(() => {}, 1000);',
    ].join('\n'));
    await startPluginServer(name, directory, 'server.cjs', findCodexFolder);
    await stopPluginServer(name);
    return (await readFile(path.join(directory, 'path.txt'), 'utf8')).split(path.delimiter);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

test('a plugin finds the Codex that chats run, after everything already on PATH', async () => {
  const codexFolder = path.join(os.tmpdir(), 'codex-app', 'bin');
  const folders = await pathSeenByPlugin('with-codex', () => codexFolder);
  assert.equal(folders.at(-1), codexFolder);
  assert.ok(folders.length > 1);
});

test('a plugin still starts when there is no Codex, or looking for it fails', async () => {
  const expected = (process.env.PATH ?? '').split(path.delimiter);
  assert.deepEqual(await pathSeenByPlugin('without-codex', () => null), expected);
  assert.deepEqual(await pathSeenByPlugin('failing-codex', () => { throw new Error('no access'); }), expected);
});
