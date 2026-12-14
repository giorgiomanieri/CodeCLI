import { stripAnsiSequences } from '@/shared/utils.js';

/**
 * Whether the Claude Code TUI in a pty shows a selection dialog right now (a permission prompt,
 * a plan approval, a "use this API key?"): read from its recent output. A write from the chat
 * would answer such a dialog without the person seeing it, since Enter confirms the highlighted
 * option.
 *
 * Calibrated on the strings of claude 2.1.x. A dialog is its question line ("Do you want to …?",
 * "Would you like to proceed?") with one of its option lines in the same render. It closes on the
 * input prompt's footer, on any hook event of the session (see `close`), and after
 * DIALOG_QUIET_CLOSE_MS of output that no longer draws it: never for a whole agent turn.
 */

const QUESTION_PATTERN = /Do you want to [^?\r\n]{1,200}\?|Would you like to proceed\?/g;
// An option line of the dialog, in the same render as its question.
const OPTION_PATTERN = /Yes, and don't ask again|No, and tell Claude what to do differently|(?:^|\n)[\s│❯>]*\d\.\s+(?:Yes|No)\b/;
// How far below its question an option line may be drawn.
const OPTION_SPAN_CHARS = 800;
// The input prompt is back (its footer, or the mode line of a bypass session): no dialog waits.
const CLOSED_PATTERNS: RegExp[] = [
  /\? for shortcuts/g,
  /⏵⏵/g,
];
// Kept from the previous chunks: a dialog drawn across several chunks is still recognised.
const TAIL_CHARS = 1500;
/** Output that goes on this long without drawing the dialog again closes it. */
export const DIALOG_QUIET_CLOSE_MS = 5000;
/** An Enter this soon after a text write is judged on the state before that text's echo. */
export const ENTER_AFTER_TEXT_MS = 2000;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The person's own text as the TUI echoes it: its words, wrapped anywhere between them, and
// possibly inside the input box's border.
function echoPattern(text: string): RegExp | null {
  const words = stripAnsiSequences(text).trim().split(/\s+/).filter(Boolean).slice(0, 400);
  if (words.length === 0) return null;
  return new RegExp(words.map(escapeRegExp).join('[\\s│]+'), 'g');
}

function lastDialogIndex(text: string): number {
  let last = -1;
  QUESTION_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(QUESTION_PATTERN)) {
    const index = match.index ?? -1;
    const below = text.slice(index + match[0].length, index + match[0].length + OPTION_SPAN_CHARS);
    if (OPTION_PATTERN.test(below) && index > last) last = index;
  }
  return last;
}

function lastClosedIndex(text: string): number {
  let last = -1;
  for (const pattern of CLOSED_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index !== undefined && match.index > last) last = match.index;
    }
  }
  return last;
}

const isEnterOnly = (data: string) => /^[\r\n]+$/.test(data);

export type TuiDialogTracker = {
  push(chunk: string): void;
  isOpen(): boolean;
  /** Whether a write of `data` from the chat would land in a dialog. */
  isOpenFor(data: string): boolean;
  /** A write from the chat reached the pty: its echo is not the TUI's own output. */
  noteWrite(data: string): void;
  /** A hook event of the session: the TUI is at work or back at its prompt, not in a dialog. */
  close(): void;
};

export function createTuiDialogTracker(options: { now?: () => number } = {}): TuiDialogTracker {
  const now = options.now ?? Date.now;
  let open = false;
  let tail = '';
  // When the open dialog was last drawn.
  let drawnAt = 0;
  let echo: RegExp | null = null;
  // The state before the last text write, for the Enter that follows it.
  let beforeText: { open: boolean; at: number } | null = null;

  const close = () => {
    open = false;
    tail = '';
  };

  return {
    push(chunk) {
      const clean = stripAnsiSequences(chunk);
      const window = tail + clean;
      tail = window.slice(-TAIL_CHARS);
      const withoutEcho = (text: string) => (echo ? text.replace(echo, ' ') : text);
      const own = withoutEcho(window);
      const lastDialog = lastDialogIndex(own);
      const lastClosed = lastClosedIndex(own);
      if (lastClosed > lastDialog) {
        close();
        return;
      }
      // Whether this chunk draws the dialog (again): a dialog only kept in the tail is not redrawn.
      const fresh = withoutEcho(clean);
      QUESTION_PATTERN.lastIndex = 0;
      const drawnNow = QUESTION_PATTERN.test(fresh) || OPTION_PATTERN.test(fresh);
      if (lastDialog !== -1 && (!open || drawnNow)) {
        open = true;
        drawnAt = now();
        return;
      }
      if (open && now() - drawnAt >= DIALOG_QUIET_CLOSE_MS) close();
    },
    isOpen: () => open,
    isOpenFor(data) {
      if (isEnterOnly(data) && beforeText && now() - beforeText.at <= ENTER_AFTER_TEXT_MS) {
        return beforeText.open;
      }
      return open;
    },
    noteWrite(data) {
      if (isEnterOnly(data)) {
        beforeText = null;
        return;
      }
      beforeText = { open, at: now() };
      echo = echoPattern(data) ?? echo;
    },
    close,
  };
}
