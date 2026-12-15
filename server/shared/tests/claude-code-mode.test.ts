import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { codeModeSettingsEnv, isCodeModeEnabled, saveCodeModeChoice } from '@/shared/claude-code-mode.js';
import { resolveClaudeConfigDir, resolveClaudeGlobalConfigPath } from '@/shared/utils.js';

test("Claude's own settings decide until a choice is made, and are never written", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'code-mode-'));
  const configDir = process.env.CLAUDE_CONFIG_DIR;
  delete process.env.CLAUDE_CONFIG_DIR;
  try {
    const settings = path.join(home, '.claude', 'settings.json');
    const contents = JSON.stringify({ env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' } });
    fs.mkdirSync(path.dirname(settings));
    fs.writeFileSync(settings, contents);

    assert.equal(isCodeModeEnabled(null, home), true);
    assert.equal(codeModeSettingsEnv(null, home), null);

    saveCodeModeChoice(false, null, home);
    assert.equal(isCodeModeEnabled(null, home), false);
    assert.deepEqual(codeModeSettingsEnv(null, home), { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '0' });

    // One session's own choice stands whatever the general one becomes, and changes no other.
    saveCodeModeChoice(true, 'session-1', home);
    saveCodeModeChoice(false, null, home);
    assert.deepEqual(codeModeSettingsEnv('session-1', home), { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' });
    assert.equal(isCodeModeEnabled('session-2', home), false);

    // A session keeps the mode of its first launch when the general choice changes afterwards.
    saveCodeModeChoice(true, null, home);
    assert.deepEqual(codeModeSettingsEnv('session-3', home), { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' });
    saveCodeModeChoice(false, null, home);
    assert.deepEqual(codeModeSettingsEnv('session-3', home), { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' });
    assert.equal(isCodeModeEnabled('session-3', home), true);
    assert.equal(fs.readFileSync(settings, 'utf8'), contents);
  } finally {
    if (configDir !== undefined) process.env.CLAUDE_CONFIG_DIR = configDir;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("Claude's configuration is found in CLAUDE_CONFIG_DIR, global file included", () => {
  const previous = process.env.CLAUDE_CONFIG_DIR;
  const folder = path.join(os.tmpdir(), 'altra-cartella-claude');
  try {
    process.env.CLAUDE_CONFIG_DIR = folder;
    assert.equal(resolveClaudeConfigDir(), folder);
    assert.equal(resolveClaudeGlobalConfigPath(), path.join(folder, '.claude.json'));
    delete process.env.CLAUDE_CONFIG_DIR;
    assert.equal(resolveClaudeConfigDir('home'), path.join('home', '.claude'));
    assert.equal(resolveClaudeGlobalConfigPath('home'), path.join('home', '.claude.json'));
  } finally {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
  }
});
