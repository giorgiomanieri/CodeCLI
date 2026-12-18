import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildCodaPrompt, codaPromptFor } from '../coda-prompt.js';

test('buildCodaPrompt names the file and the session', () => {
  const dir = path.join('D:', 'Pianeta', '.codecli', 'coda');
  const prompt = buildCodaPrompt({ sessionId: 'a1', name: 'Clima', codaDir: dir });
  assert.match(prompt, /^# Work queue/);
  assert.ok(prompt.includes('"Clima"'));
  assert.ok(prompt.includes(path.join(dir, 'a1.json')));
  assert.ok(prompt.includes(path.join(dir, 'progetto.json')));
  assert.ok(prompt.includes('[CodeCLI queue]'));
});

test('codaPromptFor returns null for an unknown session or one without a project', () => {
  assert.equal(codaPromptFor(null, () => null), null);
  assert.equal(codaPromptFor('x', () => null), null);
  assert.equal(codaPromptFor('x', () => ({ custom_name: 'A', project_path: null })), null);
});

test('codaPromptFor makes the folder and falls back to a short name', async () => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'coda-prompt-'));
  try {
    const prompt = codaPromptFor('abcdef1234567', () => ({ custom_name: '  ', project_path: project })) ?? '';
    assert.ok(prompt.includes('"Session abcdef12"'));
    assert.equal(await readFile(path.join(project, '.codecli', 'coda', '.gitignore'), 'utf8'), '*\n');
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
