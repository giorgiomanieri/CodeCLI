import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { appDataDir } from '@/shared/app-identity.js';
import { resolveClaudeConfigDir } from '@/shared/utils.js';

/**
 * Claude Code's Code Mode (experimental) is turned on by one environment
 * variable, read when Claude starts. The choice made in the app is kept in its
 * own folder and handed to each launch as settings, which outrank the `env`
 * of the user's ~/.claude/settings.json: that file is never written, and
 * sessions started outside the app keep following it.
 */
const CODE_MODE_ENV = 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE';

const choicePath = (homeDirectory: string) => path.join(appDataDir(homeDirectory), 'claude-code-mode.json');

function readJson(filePath: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

const isOn = (value: unknown) => ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());

const readSessionChoices = (choices: Record<string, unknown> | null) =>
  (choices?.sessions && typeof choices.sessions === 'object' ? choices.sessions as Record<string, unknown> : {});

/** The choice made in the app, the session's own before the general one; null while there is none and Claude's own configuration decides. */
function readCodeModeChoice(sessionId: string | null, homeDirectory: string): boolean | null {
  const choices = readJson(choicePath(homeDirectory));
  const ownChoice = sessionId ? readSessionChoices(choices)[sessionId] : undefined;
  const enabled = typeof ownChoice === 'boolean' ? ownChoice : choices?.enabled;
  return typeof enabled === 'boolean' ? enabled : null;
}

/** Whether `sessionId` (null: any new session) starts in Code Mode the next time. Used by the claude-mods module for its switch. */
export function isCodeModeEnabled(sessionId: string | null = null, homeDirectory: string = os.homedir()): boolean {
  const choice = readCodeModeChoice(sessionId, homeDirectory);
  if (choice !== null) return choice;
  const configured = readJson(path.join(resolveClaudeConfigDir(homeDirectory), 'settings.json'))?.env as Record<string, unknown> | undefined;
  return isOn(configured?.[CODE_MODE_ENV] ?? process.env[CODE_MODE_ENV]);
}

/** Saves the choice for one session, or (null) for every session without its own. Used by the claude-mods module. */
export function saveCodeModeChoice(enabled: boolean, sessionId: string | null = null, homeDirectory: string = os.homedir()): void {
  const target = choicePath(homeDirectory);
  const choices = readJson(target) ?? {};
  const next = sessionId
    ? { ...choices, sessions: { ...readSessionChoices(choices), [sessionId]: enabled } }
    : { ...choices, enabled };
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(next)}\n`);
}

/** The `env` settings that start Claude with Code Mode on or off. Used here and by the claude-mods module for its comparisons. */
export const codeModeEnv = (enabled: boolean): Record<string, string> => ({ [CODE_MODE_ENV]: enabled ? '1' : '0' });

/**
 * The `env` settings a launch needs for the choice, or null while there is none. Used by the shell service (through the server) and the Claude runtime.
 * A session's first launch fixes its mode: the general choice is for new sessions, and one resumed
 * after that changed would otherwise lose Code Mode for good. Only its own switch turns it off.
 */
export function codeModeSettingsEnv(sessionId: string | null = null, homeDirectory: string = os.homedir()): Record<string, string> | null {
  // Tests launch made-up sessions: under Node's test runner the person's own file is left alone.
  const isRealFileInTest = Boolean(process.env.NODE_TEST_CONTEXT) && homeDirectory === os.homedir();
  if (sessionId && !isRealFileInTest && typeof readSessionChoices(readJson(choicePath(homeDirectory)))[sessionId] !== 'boolean') {
    try {
      saveCodeModeChoice(isCodeModeEnabled(sessionId, homeDirectory), sessionId, homeDirectory);
    } catch (error) {
      // A launch never fails for this: the session then follows the general choice.
      console.error('[code-mode] could not remember the mode of the session:', error instanceof Error ? error.message : error);
    }
  }
  const choice = readCodeModeChoice(sessionId, homeDirectory);
  return choice === null ? null : codeModeEnv(choice);
}
