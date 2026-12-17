import { comparisonKey, extractImagePaths } from '@/modules/chat/utils/messageImagePaths';
import type { ChatMessage, Question } from '@/shared/types';

/**
 * Picks the images a question card shows. Claude is asked to name the file in
 * every question about an image (server/shared/claude-session-prompt.ts); when
 * it does not, the images the person was last shown are offered instead.
 */

const MAX_IMAGES = 6;

/** `recent`: the question named none, so these may have nothing to do with it and are labelled so. */
export type QuestionImages = { paths: string[]; source: 'question' | 'recent' };

/** The images a question and its options name, each once. */
function namedImages(question: Question): string[] {
  const texts = [question.question, ...(question.options ?? []).flatMap((option) => [option.label, option.description ?? ''])];
  const byKey = new Map<string, string>();
  for (const path of texts.flatMap((text) => extractImagePaths(String(text ?? '')))) {
    if (!byKey.has(comparisonKey(path))) byKey.set(comparisonKey(path), path);
  }
  return [...byKey.values()].slice(0, MAX_IMAGES);
}

/** The images for the question at `index`: its own, else those of the nearest earlier question, else the recent ones. */
export function selectQuestionImages(questions: Question[], index: number, recentPaths: string[]): QuestionImages {
  for (let current = index; current >= 0; current -= 1) {
    const paths = namedImages(questions[current]);
    if (paths.length > 0) return { paths, source: 'question' };
  }
  return { paths: recentPaths, source: 'recent' };
}

/** A tool's input as an object; some rows carry it as JSON text. */
function readToolInput(input: unknown): Record<string, unknown> {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

/** The images a transcript row put before the person; a file Claude only read for itself is not one. */
function shownImages(message: ChatMessage): string[] {
  if (message.type !== 'assistant' || message.isThinking) return [];
  if (!message.isToolUse) return extractImagePaths(String(message.content || ''));
  const input = readToolInput(message.toolInput);
  if (message.toolName === 'SendUserFile' && Array.isArray(input.files)) {
    return input.files.flatMap((file) => extractImagePaths(`\`${String(file)}\``));
  }
  if (message.toolName === 'AskUserQuestion' && Array.isArray(input.questions)) {
    return (input.questions as Question[]).flatMap(namedImages);
  }
  return [];
}

/** The images of the last row that showed the person any, within the current turn. */
export function findRecentImagePaths(messages: ChatMessage[]): string[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].type === 'user') return [];
    const paths = shownImages(messages[index]);
    if (paths.length > 0) return paths.slice(0, MAX_IMAGES);
  }
  return [];
}

/** A question's text with each image path cut to its file name: the image itself is shown below it. */
export function questionDisplayText(text: string): string {
  return extractImagePaths(text).reduce((shown, path) => {
    const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    return shown.split(`\`${path}\``).join(name).split(path).join(name);
  }, text);
}
