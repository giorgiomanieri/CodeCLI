import type { ChatMessage } from '@/shared/types';

/** How far from its end a message still asks: a question may be followed by its options. */
const TAIL_LENGTH = 600;

const lastMessage = (messages: ChatMessage[]) => (
  messages.filter((message) => !message.isThinking && !message.sideQuestion).at(-1)
);

const withoutFences = (text: string) => text.replace(/```[\s\S]*?(```|$)/g, ' ');
/** Code and addresses blanked out at the same length: a question mark or an "or" in them says nothing. */
const mask = (text: string) => text.replace(/`[^`]*`|https?:\/\/\S+/g, (match) => '_'.repeat(match.length));

const toPlainText = (text: string) => text
  .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  .replace(/\*\*|__|`/g, '')
  .trim();

export type QuestionOption = { label: string; description?: string };
export type OpenQuestion = {
  /** The message that asks: a new question has another one. */
  id: string;
  text: string;
  /** `yes-no`: the two buttons are the card's own, in the app's language. */
  options: QuestionOption[] | 'yes-no';
};

const MAX_OPTIONS = 8;
const LIST_ITEM = /^\s{0,3}(?:[-*+•]|\d{1,2}[.)]|[A-Za-z][.)])\s+(.+)$/;
/** Asks to pick among things, wherever it stands in the sentence (it, en, fr, es, de). */
const CHOICE = /(?:^|[\s,¿(])(?:quale|quali|which|quel|quelle|quels|quelles|cu[aá]l|cu[aá]les|welche[rsnm]?)(?=[\s,?]|$)/i;
/** Opens a question that yes or no does not answer. */
const OPEN = /(?:^|[,;:]\s*|¿)(?:(?:e|ma|and|but|et|mais|y|pero|und|aber)\s+)?(?:(?:a|di|da|in|con|per|su|de|en|with|for|mit|pour|por)\s+)?(?:che|cosa|cos|come|quando|dove|chi|perch[eé]|quant[oaie]|what|how|when|where|who|why|que|qu|quoi|comment|quand|où|qui|pourquoi|combien|qu[eé]|c[oó]mo|cu[aá]ndo|d[oó]nde|qui[eé]n|cu[aá]nt[oa]s?|was|wie|wann|wo|wer|warum|wieviele?)(?=[\s'’,?]|$)/i;
const ALTERNATIVE = /\s(?:o|oppure|or|ou|oder)\s/i;
const YES_OR_NO = /^(?:s[iì]|yes|oui|s[ií]|ja|no|non|nein)(?=[\s,.:;—–-]|$)/i;

function toOption(item: string): QuestionOption {
  const bold = item.match(/^\*\*(.+?)\*\*\s*[:.—–-]?\s*([\s\S]*)$/);
  if (!bold) return { label: toPlainText(item) };
  const description = toPlainText(bold[2]);
  return { label: toPlainText(bold[1]).replace(/:$/, ''), ...(description ? { description } : {}) };
}

/** The items of a list, or null when other text stands among them. An indented line continues its item. */
function readList(lines: string[]): string[] | null {
  const items: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const item = line.match(LIST_ITEM);
    if (item) items.push(item[1].trim());
    else if (items.length > 0 && /^\s{2,}/.test(line)) items[items.length - 1] += ` ${line.trim()}`;
    else return null;
  }
  return items;
}

/** A question shorter than this ("Shall I proceed?") keeps the sentence that says to what. */
const SHORT_QUESTION = 20;

/** The last question of a line, without the sentences before it, which are already in the message. */
function lastSentence(line: string): string {
  const masked = mask(line);
  let start = 0;
  let previous = 0;
  for (const end of masked.matchAll(/[.!?？…](?:\*\*|__)?\s+(?=(?:\*\*|__)?[\p{Lu}¿"«“_])/gu)) {
    const next = end.index + end[0].length;
    if (!/[?？]/.test(masked.slice(next))) break;
    previous = start;
    start = next;
  }
  return line.slice(line.length - start < SHORT_QUESTION ? previous : start);
}

/**
 * The question that closes Claude's last message with the answers it allows:
 * the list written with it, or yes and no. Null when there is no question or
 * its answers are not clear (the person writes one). Used by ChatInterface to
 * show OpenQuestionCard.
 */
export function readOpenQuestion(messages: ChatMessage[]): OpenQuestion | null {
  const last = lastMessage(messages);
  if (last?.type !== 'assistant' || last.isToolUse || last.isStreaming || !last.content) return null;
  const lines = withoutFences(last.content).trimEnd().split('\n');
  const masked = lines.map(mask);
  const at = masked.reduce((found, line, index) => (/[?？]/.test(line) && !LIST_ITEM.test(line) ? index : found), -1);
  if (at < 0) return null;
  const after = readList(lines.slice(at + 1));
  if (!after) return null;

  const line = masked[at].replace(/\*\*|__/g, '').trim();
  const questions = line.split(/(?<=[.!?？])\s+/).filter((sentence) => /[?？]/.test(sentence));
  const question = questions[questions.length - 1];
  const isChoice = CHOICE.test(question);
  const needsWords = isChoice || OPEN.test(question) || ALTERNATIVE.test(question);
  const result = (options: OpenQuestion['options'], text = lastSentence(lines[at])): OpenQuestion => ({
    id: String(new Date(last.timestamp).getTime()), text: toPlainText(text), options,
  });
  const toOptions = (items: string[]) => {
    const options = items.map(toOption);
    const isDistinct = new Set(options.map((option) => option.label)).size === options.length;
    return isDistinct && items.length >= 2 && items.length <= MAX_OPTIONS ? options : null;
  };

  if (after.length > 0 && (needsWords || after.every((item) => YES_OR_NO.test(toPlainText(item))))) {
    const options = toOptions(after);
    return options && result(options);
  }
  if (isChoice) {
    // "1. … 2. … Which one?": the list right above the question.
    let start = at;
    while (start > 0 && (!lines[start - 1].trim() || LIST_ITEM.test(lines[start - 1]) || /^\s{2,}/.test(lines[start - 1]))) start -= 1;
    const options = toOptions(readList(lines.slice(start, at)) ?? []);
    return options && result(options);
  }
  // Two questions together: one "yes" would not say to which.
  const before = masked.slice(0, at).filter((other) => other.trim()).at(-1) ?? '';
  if (needsWords || questions.length > 1 || /[?？]\W*$/.test(before)) return null;
  // What a list after the question spells out is part of what "yes" accepts.
  return result('yes-no', [lastSentence(lines[at]), ...lines.slice(at + 1)].join('\n'));
}

/**
 * The message that closes the chat with a question, and the question itself,
 * or null. Used by ChatInterface to tell a question waiting in the chat from a
 * finished turn, which Claude Code reports with the same "waiting for your input".
 */
export function findClosingQuestion(messages: ChatMessage[]): { message: ChatMessage; text: string } | null {
  const last = lastMessage(messages);
  if (last?.type !== 'assistant' || last.isToolUse || !last.content) return null;
  const text = withoutFences(last.content).trimEnd();
  // A question mark in code or in an address asks nothing.
  const at = Math.max(mask(text).lastIndexOf('?'), mask(text).lastIndexOf('？'));
  if (at < 0 || at < text.length - TAIL_LENGTH) return null;
  const line = text.slice(text.lastIndexOf('\n', at) + 1, at + 1);
  return { message: last, text: toPlainText(lastSentence(line.replace(LIST_ITEM, '$1'))) };
}
