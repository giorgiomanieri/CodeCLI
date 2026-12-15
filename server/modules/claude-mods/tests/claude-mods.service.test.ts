import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createClaudeModsService } from '../claude-mods.service.js';

async function withPlugins(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'claude-mods-'));
  const plugin = async (name: string, hooks: unknown) => {
    await mkdir(path.join(root, name, 'hooks'), { recursive: true });
    await mkdir(path.join(root, name, '.claude-plugin'), { recursive: true });
    await writeFile(path.join(root, name, 'hooks', 'hooks.json'), JSON.stringify(hooks));
    await writeFile(path.join(root, name, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, description: `About ${name}` }));
  };
  try {
    await plugin('band', { modules: ['./register.tsx'] });
    await plugin('plain', { hooks: {} });
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('only plugins with a hooks module are mods, and a toggle goes through the claude command', async () => {
  await withPlugins(async (root) => {
    const calls: string[][] = [];
    let enabled = true;
    const service = createClaudeModsService({
      runClaude: async (args) => {
        calls.push(args);
        if (args[1] === 'disable') enabled = false;
        return JSON.stringify([
          { id: 'band@kit', version: '1.0.0', scope: 'user', enabled, installPath: path.join(root, 'band') },
          { id: 'plain@kit', version: '1.0.0', scope: 'user', enabled: true, installPath: path.join(root, 'plain') },
        ]);
      },
    });

    assert.deepEqual(await service.list(), [{
      id: 'band@kit', name: 'band', marketplace: 'kit', version: '1.0.0', description: 'About band', enabled: true, scope: 'user',
    }]);
    const after = await service.setEnabled('band@kit', false);
    assert.equal(after[0].enabled, false);
    assert.deepEqual(calls.find((args) => args[1] === 'disable'), ['plugin', 'disable', 'band@kit', '--scope', 'user']);
  });
});

test('an id that is not a plugin id never reaches the command line', async () => {
  const service = createClaudeModsService({ runClaude: async () => assert.fail('no command may run') });
  await assert.rejects(service.setEnabled('--all', false), /mod id/);
});
