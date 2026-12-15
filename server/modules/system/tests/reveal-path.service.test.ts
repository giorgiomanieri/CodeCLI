import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildRevealCommand, revealPath } from '../reveal-path.service.js';

test('a file is selected in its folder, never opened', () => {
  assert.deepEqual(buildRevealCommand('C:\\a b\\x.exe', false, 'win32'), { command: 'explorer.exe', args: ['/select,"C:\\a b\\x.exe"'] });
  assert.deepEqual(buildRevealCommand('C:\\a b', true, 'win32'), { command: 'explorer.exe', args: ['"C:\\a b"'] });
  assert.deepEqual(buildRevealCommand('/a/x.sh', false, 'darwin'), { command: 'open', args: ['-R', '/a/x.sh'] });
  assert.deepEqual(buildRevealCommand('/a/x.sh', false, 'linux'), { command: 'xdg-open', args: [path.dirname('/a/x.sh')] });
});

test('only an existing local path is opened', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'reveal-'));
  const opened: unknown[] = [];
  const open = async (command: unknown) => { opened.push(command); };
  try {
    await writeFile(path.join(root, 'a.txt'), '');
    await revealPath({ path: path.join(root, 'a.txt'), projectId: '' }, open);
    assert.equal(opened.length, 1);
    for (const missing of ['', 'a.txt', path.join(root, 'b.txt'), '\\\\server\\share', '//server/share']) {
      await assert.rejects(revealPath({ path: missing, projectId: '' }, open), { code: 'PATH_NOT_FOUND' });
    }
    assert.equal(opened.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
