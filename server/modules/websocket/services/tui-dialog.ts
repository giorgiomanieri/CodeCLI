import { stripAnsiSequences } from '@/shared/utils.js';

/**
 * Whether the Claude Code TUI in a pty shows a selection dialog right now (a permission prompt,
 * an AskUserQuestion menu, a plan approval): read from its recent output. A write from the chat
 * would answer such a dialog without the person seeing it, since Enter confirms the highlighted
 * option.
 */

// A highlighted numbered option, the menu footer, or a "Do you want to …?" followed by options.
const DIALOG_PATTERNS: RegExp[] = [
  /❯\s*\d+\.\s/g,
  /Enter to select/gi,
  /Esc to cancel/gi,
  /Do you want to [^?]{0,200}\?[\s\S]{0,400}?\b1\.\s/g,
];
// Back to the input prompt, or at work: no dialog is waiting.
const CLOSED_PATTERNS: RegExp[] = [
  /\? for shortcuts/g,
  /esc to interrupt/gi,
  /⏵⏵/g,
];
// Kept from the previous chunks: a dialog drawn across several chunks is still recognised.
const TAIL_CHARS = 1500;

function lastMatchIndex(text: string, patterns: RegExp[]): number {
  let last = -1;
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index !== undefined && match.index > last) last = match.index;
    }
  }
  return last;
}

export type TuiDialogTracker = {
  push(chunk: string): void;
  isOpen(): boolean;
};

export function createTuiDialogTracker(): TuiDialogTracker {
  let open = false;
  let tail = '';
  return {
    push(chunk) {
      const window = tail + stripAnsiSequences(chunk);
      tail = window.slice(-TAIL_CHARS);
      const lastDialog = lastMatchIndex(window, DIALOG_PATTERNS);
      const lastClosed = lastMatchIndex(window, CLOSED_PATTERNS);
      if (lastDialog === -1 && lastClosed === -1) return;
      open = lastDialog > lastClosed;
    },
    isOpen: () => open,
  };
}
