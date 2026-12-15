import xtermHeadless from '@xterm/headless';

import type { TuiDialog, TuiDialogOption, TuiMods, TuiState } from '@/shared/types.js';

import { readLiveText } from './tui-live-text.js';
import { findTuiPane, readTuiMods, tuiMouseInput } from './tui-mods.js';

/**
 * What the Claude Code TUI shows in a pty right now, read from its rendered screen.
 *
 * The TUI places words with cursor moves, so its raw output has no spaces and no line order
 * ("Quicksafetycheck:"). The output is replayed in a headless terminal of the same size and the
 * rows are read from there: any menu with a highlighted option is found, whatever its wording.
 */

// A rule or the top of a box: what is above it does not belong to the dialog.
const RULE_PATTERN = /^[\s╭╮╰╯┌┐└┘├┤─━═▔▁╌]*[─━═▔▁╌]{10,}[\s╭╮╰╯┌┐└┘├┤─━═▔▁╌]*$/;
const FOOTER_PATTERN = /\b(?:enter|return)\s+to\s+\w+|\besc(?:ape)?\s+to\s+(?:cancel|go back|exit|close|skip)\b|\bpress\s+enter\b/i;
const CONTINUE_PATTERN = /\bpress\s+enter\b|\benter\s+to\s+(?:continue|confirm)\b/i;
// The hints of a turn at work or of the input prompt: never a dialog's footer.
const NOT_FOOTER_PATTERN = /esc to interrupt|\? for shortcuts|⏵⏵|shift\+tab to cycle/i;
const CURSOR_PATTERN = /^(\s*)[❯›▶]\s+(?=\S)/;
const NUMBERED_PATTERN = /^(\d{1,2})\.\s+/;
// The mark on the current choice of a settings menu (first-run theme picker), which has no footer.
const CHOSEN_PATTERN = /^([\s❯›▶]*)✔(?=\s)/;
// Claude Code's welcome picture: not text, and what is above it is not the dialog's.
const ARTWORK_PATTERN = /[░▒▓█]|\.{10,}/;
const PROMPT_PATTERN = /^\s*[❯>](?:\s|$)/;
// How many rows above the options are read as the dialog's text.
const MAX_BODY_ROWS = 24;
const FOOTER_ROWS = 4;

/** A row without the border of the box it is in, nor the side panel drawn to its right. */
function cleanRow(row: string): string {
  return row.replace(/^(\s*)[│┃](?=\s|$)/, '$1 ').replace(/\s+[│┃](?:\s.*)?$/, '').trimEnd();
}

const indentOf = (row: string) => row.length - row.trimStart().length;
const isBlank = (row: string | undefined) => row === undefined || row.trim() === '';

type OptionRow = { row: number; label: string; number: number | null; selected: boolean; description: string[] };

/** The options around the highlighted one: rows whose label starts in the same column. */
function readOptions(rows: string[], cursorRow: number): OptionRow[] {
  const cursor = rows[cursorRow].match(CURSOR_PATTERN);
  if (!cursor) return [];
  const labelColumn = cursor[0].length;
  const toOption = (row: number, text: string, selected: boolean): OptionRow => {
    const number = text.match(NUMBERED_PATTERN);
    return {
      row,
      label: number ? text.slice(number[0].length).trim() : text.trim(),
      number: number ? Number(number[1]) : null,
      selected,
      description: [],
    };
  };
  const highlighted = toOption(cursorRow, rows[cursorRow].slice(labelColumn), true);
  const isNumbered = highlighted.number !== null;
  const options = [highlighted];

  const scan = (step: 1 | -1) => {
    let expected = (highlighted.number ?? 0) + step;
    let blanks = 0;
    // Rows between two options: upwards they belong to the option found next.
    let between: string[] = [];
    for (let row = cursorRow + step; row >= 0 && row < rows.length; row += step) {
      const text = rows[row];
      if (isBlank(text) || RULE_PATTERN.test(text)) {
        blanks += 1;
        // Numbers tell a menu's options apart from the text around it even across a gap.
        if (!isNumbered || blanks > 1) return;
        continue;
      }
      if (FOOTER_PATTERN.test(text) && indentOf(text) < labelColumn) return;
      const sameColumn = indentOf(text) === labelColumn;
      const number = text.trim().match(NUMBERED_PATTERN);
      const isOption = isNumbered
        ? number !== null && Number(number[1]) === expected && Math.abs(indentOf(text) - labelColumn) <= 1
        : sameColumn;
      if (isOption) {
        const option = toOption(row, text.trim(), false);
        if (step === 1) options.push(option);
        else {
          option.description = between.reverse();
          options.unshift(option);
        }
        between = [];
        blanks = 0;
        expected += step;
        continue;
      }
      if (indentOf(text) < labelColumn || blanks > 0) return;
      if (step === 1) options[options.length - 1].description.push(text.trim());
      else between.push(text.trim());
    }
  };
  scan(-1);
  scan(1);
  return options;
}

/** The dialog's text above `endRow`, up to the rule that opens it: paragraphs, unwrapped. */
function readBody(rows: string[], endRow: number): string[] {
  const paragraphs: string[] = [];
  let current: string[] = [];
  let start = endRow;
  while (start > 0 && endRow - start < MAX_BODY_ROWS && !RULE_PATTERN.test(rows[start - 1]) && !ARTWORK_PATTERN.test(rows[start - 1])) start -= 1;
  for (let row = start; row < endRow; row += 1) {
    if (isBlank(rows[row])) {
      if (current.length > 0) paragraphs.push(current.join(' '));
      current = [];
    } else {
      current.push(rows[row].trim());
    }
  }
  if (current.length > 0) paragraphs.push(current.join(' '));
  return paragraphs;
}

/** The dialog on a screen given as its rows, or null. Exported for this module's tests. */
export function readTuiDialog(screenRows: string[]): Omit<TuiDialog, 'id'> | null {
  // A message of several lines in the input box looks like a menu: "❯ first", "  second".
  if (showsInputPrompt(screenRows)) return null;
  const cleaned = screenRows.map(cleanRow);
  // The mark moves its label two columns to the right: without it all labels line up.
  const rows = cleaned.map((row) => row.replace(CHOSEN_PATTERN, '$1 '));
  const drawn = rows.map((row, index) => ({ row, index })).filter(({ row }) => !isBlank(row) && !RULE_PATTERN.test(row));
  const tail = drawn.slice(-FOOTER_ROWS);
  if (tail.some(({ row }) => NOT_FOOTER_PATTERN.test(row))) return null;
  const footer = [...tail].reverse().find(({ row }) => FOOTER_PATTERN.test(row) && !CURSOR_PATTERN.test(row));

  for (const { row, index } of [...drawn].reverse()) {
    if (!CURSOR_PATTERN.test(row)) continue;
    const options = readOptions(rows, index);
    const isMenu = options.length >= 2 && (
      footer !== undefined || options[0].number === 1 || options.some((option) => CHOSEN_PATTERN.test(cleaned[option.row])));
    if (!isMenu) break;
    return {
      body: readBody(rows, options[0].row),
      options: options.map((option): TuiDialogOption => ({
        label: option.label,
        ...(option.description.length > 0 ? { description: option.description.join(' ') } : {}),
        selected: option.selected,
      })),
    };
  }
  if (footer && CONTINUE_PATTERN.test(footer.row)) {
    return { body: readBody(rows, footer.index), options: [] };
  }
  return null;
}

/** Whether the screen shows the input prompt, so a message can be typed. Exported for tests. */
export function showsInputPrompt(screenRows: string[]): boolean {
  const rows = screenRows.map(cleanRow);
  if (rows.some((row) => /\? for shortcuts|⏵⏵/.test(row))) return true;
  return rows.some((row, index) => {
    if (!PROMPT_PATTERN.test(row) || !RULE_PATTERN.test(rows[index - 1] ?? '')) return false;
    return rows.slice(index + 1).some((below) => RULE_PATTERN.test(below));
  });
}

export type TuiScreen = {
  write(chunk: string): void;
  resize(cols: number, rows: number): void;
  /** Read from the screen as drawn so far. */
  state(): TuiState;
  /** Resolves at the next change of the screen, or after `timeoutMs`. */
  nextChange(timeoutMs: number): Promise<void>;
  /** What Claude Code's mods draw right now. Reads the whole screen, so it is called once per burst of output. */
  mods(): TuiMods;
  /** What to write to the terminal for a mouse action on a cell, or null when it would not be read as one. */
  mouseInput(col: number, row: number, action: 'click' | 'up' | 'down'): string | null;
  dispose(): void;
};

/** Used by the shell websocket service: one screen for each Claude terminal. `onChange` gets every new state. */
export function createTuiScreen(
  { cols, rows, onChange, onDraw }: {
    cols: number;
    rows: number;
    onChange?: (state: TuiState) => void;
    /** Called after every output drawn, whatever it changed. */
    onDraw?: () => void;
  },
): TuiScreen {
  const terminal = new xtermHeadless.Terminal({ cols, rows, scrollback: 0, allowProposedApi: true });
  const waiting = new Set<() => void>();
  let dialogCount = 0;
  // Latched: once drawn, the prompt is back as soon as no dialog covers it, whatever mode it is in.
  let promptSeen = false;
  let last: TuiState = { ready: false, dialog: null };
  let lastKey = JSON.stringify(last);

  const read = (): TuiState => {
    const buffer = terminal.buffer.active;
    // A mod's pane beside the dialog is not part of its rows.
    const pane = findTuiPane(terminal);
    const screenRows = Array.from({ length: terminal.rows }, (_, row) => (
      buffer.getLine(buffer.baseY + row)?.translateToString(true, 0, pane && row < pane.rows ? pane.col : undefined) ?? ''));
    const dialog = readTuiDialog(screenRows);
    // The id names the question, not where its highlight is: an answer moves that.
    const sameDialog = dialog && last.dialog
      && JSON.stringify([dialog.body, dialog.options.map((option) => option.label)])
        === JSON.stringify([last.dialog.body, last.dialog.options.map((option) => option.label)]);
    if (dialog && !sameDialog) dialogCount += 1;
    promptSeen ||= showsInputPrompt(screenRows);
    const liveText = dialog ? null : readLiveText(buffer, terminal.rows, pane ? pane.col : terminal.cols, last.liveText ?? null);
    return {
      ready: !dialog && promptSeen,
      dialog: dialog ? { id: sameDialog && last.dialog ? last.dialog.id : `dialog-${dialogCount}`, ...dialog } : null,
      ...(liveText ? { liveText } : {}),
    };
  };

  const update = () => {
    const state = read();
    const key = JSON.stringify(state);
    if (key !== lastKey) {
      last = state;
      lastKey = key;
      onChange?.(state);
    }
    onDraw?.();
    const resolvers = [...waiting];
    waiting.clear();
    resolvers.forEach((resolve) => resolve());
  };

  return {
    write: (chunk) => terminal.write(chunk, update),
    resize(nextCols, nextRows) {
      if (nextCols > 0 && nextRows > 0) terminal.resize(nextCols, nextRows);
    },
    state: () => last,
    nextChange: (timeoutMs) => new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        waiting.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      waiting.add(finish);
    }),
    mods: () => readTuiMods(terminal),
    mouseInput: (col, row, action) => tuiMouseInput(terminal, col, row, action),
    dispose: () => terminal.dispose(),
  };
}

// A menu longer than this is not walked through with the arrow keys.
const MAX_ARROW_STEPS = 40;
const REDRAW_TIMEOUT_MS = 800;

/**
 * Chooses an option of the dialog as a person does: arrows until the option is highlighted on
 * the screen, then Enter. Enter is pressed only once the screen shows the wanted option
 * highlighted, so a redraw or another dialog in between never confirms something else.
 * `optionIndex` null answers a dialog without options ("Press Enter to continue").
 */
export async function answerTuiDialog(
  screen: TuiScreen,
  write: (data: string) => void,
  { dialogId, optionIndex }: { dialogId: string; optionIndex: number | null },
): Promise<boolean> {
  for (let step = 0; step <= MAX_ARROW_STEPS; step += 1) {
    const { dialog } = screen.state();
    if (!dialog || dialog.id !== dialogId) return false;
    if (dialog.options.length === 0) {
      if (optionIndex !== null) return false;
      write('\r');
      return true;
    }
    if (optionIndex === null || !dialog.options[optionIndex]) return false;
    const selected = dialog.options.findIndex((option) => option.selected);
    if (selected === optionIndex) {
      write('\r');
      return true;
    }
    const redrawn = screen.nextChange(REDRAW_TIMEOUT_MS);
    write(selected < optionIndex ? '\x1b[B' : '\x1b[A');
    await redrawn;
  }
  return false;
}
