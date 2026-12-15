import type { IBufferCell, Terminal } from '@xterm/headless';

import type { TuiMods, TuiRegion, TuiRun } from '@/shared/types.js';

/**
 * The parts of Claude Code's screen that its mods draw, read with their colours so the chat can
 * show them: the pane, seated right of a line that runs down from the top of the screen and
 * closed by a ✕ in its first row, and the bands, the rows above the prompt that open with a
 * `[-]` control at their right end.
 */

type Cell = { char: string; width: number; style: Omit<TuiRun, 'text'> };

// A shorter line is a table or a box of the conversation.
const MIN_PANE_ROWS = 8;
const MIN_PANE_COLS = 12;
const MAX_BAND_ROWS = 16;
const BAND_CONTROL = /\[[-+]\]\s*$/;
const CLOSE_GLYPH = /[✕×✖]\s*$/;
const RULE = /^\s*[─━]{10,}/;
const PROMPT = /^\s*[❯>](?:\s|$)/;

const hex = (value: number) => `#${value.toString(16).padStart(6, '0')}`;
const CUBE = [0, 95, 135, 175, 215, 255];

/** A colour of the 256 colour palette: the first 16 follow the app's theme, so they stay names. */
function paletteColor(index: number): string {
  if (index < 16) return `ansi${index}`;
  if (index >= 232) {
    const grey = 8 + (index - 232) * 10;
    return hex((grey << 16) | (grey << 8) | grey);
  }
  const value = index - 16;
  return hex((CUBE[Math.floor(value / 36)] << 16) | (CUBE[Math.floor(value / 6) % 6] << 8) | CUBE[value % 6]);
}

function styleOf(cell: IBufferCell): Omit<TuiRun, 'text'> {
  const color = (isRgb: boolean, isPalette: boolean, value: number) =>
    (isRgb ? hex(value) : isPalette ? paletteColor(value) : undefined);
  const fg = color(cell.isFgRGB(), cell.isFgPalette(), cell.getFgColor());
  const bg = color(cell.isBgRGB(), cell.isBgPalette(), cell.getBgColor());
  return {
    ...(fg ? { fg } : {}),
    ...(bg ? { bg } : {}),
    ...(cell.isBold() ? { bold: true } : {}),
    ...(cell.isDim() ? { dim: true } : {}),
    ...(cell.isItalic() ? { italic: true } : {}),
    ...(cell.isUnderline() ? { underline: true } : {}),
    ...(cell.isInverse() ? { inverse: true } : {}),
  };
}

function readGrid(terminal: Terminal): Cell[][] {
  const buffer = terminal.buffer.active;
  return Array.from({ length: terminal.rows }, (_, row) => {
    const line = buffer.getLine(buffer.baseY + row);
    return Array.from({ length: terminal.cols }, (_unused, col) => {
      const cell = line?.getCell(col);
      return cell
        ? { char: cell.getChars() || ' ', width: cell.getWidth(), style: styleOf(cell) }
        : { char: ' ', width: 1, style: {} };
    });
  });
}

const textOf = (cells: Cell[]) => cells.map((cell) => (cell.width === 0 ? '' : cell.char)).join('');

function toRuns(cells: Cell[]): TuiRun[] {
  const runs: TuiRun[] = [];
  let lastKey = '';
  for (const cell of cells) {
    // The second half of a wide character.
    if (cell.width === 0) continue;
    const key = JSON.stringify(cell.style);
    if (runs.length > 0 && key === lastKey) runs[runs.length - 1].text += cell.char;
    else runs.push({ text: cell.char, ...cell.style });
    lastKey = key;
  }
  const last = runs.at(-1);
  if (last && !last.bg && !last.inverse && !last.underline) {
    last.text = last.text.trimEnd();
    if (!last.text) runs.pop();
  }
  return runs;
}

function toRegion(grid: Cell[][], row: number, endRow: number, col: number, endCol: number): TuiRegion {
  const rows = grid.slice(row, endRow).map((cells) => toRuns(cells.slice(col, endCol)));
  while (rows.length > 0 && rows[rows.length - 1].every((run) => !run.text.trim())) rows.pop();
  return { row, col, cols: endCol - col, rows };
}

/** The column of the pane's left line and how many rows it runs, or null without a pane. Used by tui-screen.ts to read dialogs beside it. */
export function findTuiPane(terminal: Terminal): { col: number; rows: number } | null {
  const buffer = terminal.buffer.active;
  const lineAt = (row: number) => buffer.getLine(buffer.baseY + row);
  if (!CLOSE_GLYPH.test(lineAt(0)?.translateToString(true) ?? '')) return null;
  for (let col = 0; col < terminal.cols - MIN_PANE_COLS; col += 1) {
    let rows = 0;
    while (rows < terminal.rows && /^[│┃|]$/.test(lineAt(rows)?.getCell(col)?.getChars() ?? '')) rows += 1;
    if (rows >= MIN_PANE_ROWS) return { col, rows };
  }
  return null;
}

/** Used by the Claude terminal's screen (tui-screen.ts): what its mods draw right now. */
export function readTuiMods(terminal: Terminal): TuiMods {
  const grid = readGrid(terminal);
  const pane = findTuiPane(terminal);
  const bandCols = pane?.col ?? terminal.cols;
  let promptRow = -1;
  for (let row = grid.length - 2; row > 0 && promptRow < 0; row -= 1) {
    if (RULE.test(textOf(grid[row])) && PROMPT.test(textOf(grid[row + 1]))) promptRow = row;
  }
  let bandRow = -1;
  for (let row = promptRow - 1; row >= 0 && promptRow - row <= MAX_BAND_ROWS; row -= 1) {
    const text = textOf(grid[row].slice(0, bandCols));
    if (!text.trim()) break;
    if (BAND_CONTROL.test(text)) bandRow = row;
  }
  return {
    pane: pane ? toRegion(grid, 0, pane.rows, pane.col + 1, terminal.cols) : null,
    bands: bandRow >= 0 ? toRegion(grid, bandRow, promptRow, 0, bandCols) : null,
  };
}

/** The mouse report for a press or a turn of the wheel on a cell of the screen; null while the program reads no mouse. */
export function tuiMouseInput(terminal: Terminal, col: number, row: number, action: 'click' | 'up' | 'down'): string | null {
  const isOnScreen = Number.isInteger(col) && Number.isInteger(row)
    && col >= 0 && row >= 0 && col < terminal.cols && row < terminal.rows;
  if (!isOnScreen || terminal.modes.mouseTrackingMode === 'none') return null;
  const at = `${col + 1};${row + 1}`;
  return action === 'click' ? `\x1b[<0;${at}M\x1b[<0;${at}m` : `\x1b[<${action === 'up' ? 64 : 65};${at}M`;
}
