import fs from 'node:fs';
import path from 'node:path';

import { appDataDir } from '@/shared/app-identity.js';
import { TASK_LIST_PROMPT } from '@/shared/claude-task-list.js';

/** The question card shows the images a question names; only Claude knows which one it is asking about. */
const QUESTION_IMAGES_PROMPT = `# Questions about images
The person often answers on a phone, where your question covers the chat and the images in it. When a question you ask with AskUserQuestion is about one or more image files on this computer, end that question's text with the full path of each image, in backticks: the app shows the picture itself, which the person can open and zoom, with only its file name in the text. Do this in every question about an image, including further questions about the same one. When an option stands for one image, put that image's path at the end of the option's description instead.`;

/** What the app adds to Claude's system prompt. Used by the Claude runtime for chat runs and, through writeSessionPrompt, for terminals. */
export function buildSessionPrompt(hasTaskTools: boolean): string {
  return [...(hasTaskTools ? [TASK_LIST_PROMPT] : []), QUESTION_IMAGES_PROMPT].join('\n\n');
}

/** Writes the file a terminal is launched with (`--append-system-prompt-file`) and returns its path, or null when it cannot be written. Called by the server at each launch. */
export function writeSessionPrompt(hasTaskTools: boolean, directory: string = appDataDir()): string | null {
  const target = path.join(directory, 'session-prompt.md');
  const content = `${buildSessionPrompt(hasTaskTools)}\n`;
  try {
    // Left alone when it already says so: another terminal may be reading it.
    if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content) return target;
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(target, content);
    return target;
  } catch (error) {
    console.warn('[WARN] Could not write the session instructions:', (error as Error).message);
    return null;
  }
}
