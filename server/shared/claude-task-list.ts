import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { appDataDir } from '@/shared/app-identity.js';
import { resolveClaudeConfigDir } from '@/shared/utils.js';

/**
 * The chat draws a progress bar from the agent's list of activities. Claude Code
 * no longer offers its task tools by default, so the sessions started by the
 * app ask for them, and are told when to use them. The user's own files are
 * never written: a value they set for the variable is the one that counts.
 */
const TASK_TOOLS_ENV = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';

/** Added to the system prompt of the sessions that have the task tools. Used by the Claude runtime for chat runs. */
export const TASK_LIST_PROMPT = `# Task list
The person follows your progress on a bar above the input, fed by your task list. For work with three or more steps, create the tasks with TaskCreate before you start, then use TaskUpdate to set each one in_progress when you begin it and completed as soon as it is done. Write them in the person's language. Skip the list for questions and small jobs. In Code Mode, call both from the scripts you are already writing, as tools.TaskCreate and tools.TaskUpdate, never in a script of their own.`;

/** Whether sessions get the task tools: yes, unless the user's own configuration says no. Used at server start and by the Claude runtime. */
export function areTaskToolsEnabled(homeDirectory: string = os.homedir()): boolean {
  let configured: unknown;
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(resolveClaudeConfigDir(homeDirectory), 'settings.json'), 'utf8')) as { env?: Record<string, unknown> } | null;
    configured = settings?.env?.[TASK_TOOLS_ENV];
  } catch {
    // No settings file, or one Claude cannot read either: nothing was chosen there.
  }
  const value = String(configured ?? process.env[TASK_TOOLS_ENV] ?? '1').trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(value);
}

/** The `env` settings of a launch for the task tools. Always present, so the settings file a terminal gets is named without ambiguity. Used by the server and the Claude runtime. */
export const taskToolsSettingsEnv = (homeDirectory: string = os.homedir()): Record<string, string> => ({
  [TASK_TOOLS_ENV]: areTaskToolsEnabled(homeDirectory) ? '1' : '0',
});

/** Writes the file terminals are launched with (`--append-system-prompt-file`) and returns its path, or null when it cannot be written. Called by the server at start. */
export function writeTaskListPrompt(directory: string = appDataDir()): string | null {
  const target = path.join(directory, 'task-list-prompt.md');
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(target, `${TASK_LIST_PROMPT}\n`);
    return target;
  } catch (error) {
    console.warn('[WARN] Could not write the task list instructions:', (error as Error).message);
    return null;
  }
}
