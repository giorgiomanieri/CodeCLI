import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { areTaskToolsEnabled, taskToolsSettingsEnv, writeTaskListPrompt } from '@/shared/claude-task-list.js';

const VARIABLE = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';

test("sessions get the task tools, unless the user's own configuration says no", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'task-list-'));
  const previous = { config: process.env.CLAUDE_CONFIG_DIR, tools: process.env[VARIABLE] };
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env[VARIABLE];
  try {
    assert.deepEqual(taskToolsSettingsEnv(home), { [VARIABLE]: '1' });

    process.env[VARIABLE] = '0';
    assert.equal(areTaskToolsEnabled(home), false);

    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings));
    fs.writeFileSync(settings, JSON.stringify({ env: { [VARIABLE]: 'true' } }));
    assert.equal(areTaskToolsEnabled(home), true, 'the settings file outranks the environment, as in Claude');
    fs.writeFileSync(settings, JSON.stringify({ env: { [VARIABLE]: '0' } }));
    assert.deepEqual(taskToolsSettingsEnv(home), { [VARIABLE]: '0' });

    const prompt = writeTaskListPrompt(path.join(home, 'app'));
    assert.match(fs.readFileSync(prompt as string, 'utf8'), /TaskCreate/);
  } finally {
    if (previous.config !== undefined) process.env.CLAUDE_CONFIG_DIR = previous.config;
    if (previous.tools === undefined) delete process.env[VARIABLE];
    else process.env[VARIABLE] = previous.tools;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
