import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildSessionPrompt, writeSessionPrompt } from '@/shared/claude-session-prompt.js';

test('sessions are told to name the image a question is about, with or without the task tools', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'session-prompt-'));
  try {
    assert.match(buildSessionPrompt(true), /TaskCreate/);
    assert.match(buildSessionPrompt(true), /AskUserQuestion/);
    assert.doesNotMatch(buildSessionPrompt(false), /TaskCreate/);
    assert.match(buildSessionPrompt(false), /AskUserQuestion/);

    const file = writeSessionPrompt(true, path.join(directory, 'app')) as string;
    assert.match(fs.readFileSync(file, 'utf8'), /TaskCreate/);
    assert.equal(writeSessionPrompt(false, path.join(directory, 'app')), file);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /TaskCreate/, 'the file follows the setting at the next launch');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the extra paragraph goes last, and a session gets its own prompt file', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'session-prompt-'));
  try {
    const prompt = buildSessionPrompt(false, '# Work queue\nmine');
    assert.ok(prompt.endsWith('# Work queue\nmine'));
    assert.equal(buildSessionPrompt(false, null), buildSessionPrompt(false));

    const own = writeSessionPrompt(false, path.join(directory, 'app'), 'abc', '# Work queue') as string;
    assert.equal(own, path.join(directory, 'app', 'session-prompts', 'abc.md'));
    assert.match(fs.readFileSync(own, 'utf8'), /# Work queue/);
    assert.equal(writeSessionPrompt(false, path.join(directory, 'app')), path.join(directory, 'app', 'session-prompt.md'));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
