import type xtermHeadless from '@xterm/headless';

/**
 * The text Claude wrote last, read from the rendered screen of its terminal while a turn is open.
 *
 * Claude Code adds a message to the transcript only when the whole block after it is written too:
 * with a long command that is a minute or more after the terminal showed the text. Calibrated on
 * what claude 2.1.347 prints: a text starts with ● in the first column, its other rows are two
 * columns in, notes ("Read 2 files", "· summary") are grey, and a row with … says the turn is open.
 */

type Buffer = InstanceType<typeof xtermHeadless.Terminal>['buffer']['active'];
type Row = NonNullable<ReturnType<Buffer['getLine']>>;
type Cell = NonNullable<ReturnType<Row['getCell']>>;

const WORKING_PATTERN = /^[^\w\s●⏺❯>│⎿─]\s+\S.*…/;
const TEXT_PATTERN = /^[●⏺]\s/;
// "Bash(npm test)", "github - search (MCP)(…)": a tool call, not a text.
const TOOL_PATTERN = /^[\w:-]+(?: - [\w -]+)?(?: \(MCP\))?\(/;
// "Running 1 shell command…", "Reading 2 files…": tools at work, drawn like a text.
const PROGRESS_PATTERN = /^(?:[●⏺]\s|\s{2})[A-Z][a-z]+ing\b.*\d.*…/;
const LIST_PATTERN = /^\s*(?:[-*•]|\d{1,2}\.)\s/;
const TABLE_PATTERN = /[┌├└│┼]/;

/** Grey, or drawn dim: Claude Code's own notes beside a text. */
function isNote(cell: Cell): boolean {
  if (cell.isDim()) return true;
  if (!cell.isFgRGB()) return cell.isFgPalette() && cell.getFgColor() === 8;
  const color = cell.getFgColor();
  const [red, green, blue] = [color >> 16, (color >> 8) & 255, color & 255];
  return red === green && green === blue && red > 0x40 && red < 0xe0;
}

// Inline code is the only text in this family of blue (dark and light theme).
function isCode(cell: Cell): boolean {
  if (!cell.isFgRGB()) return false;
  const color = cell.getFgColor();
  const [red, green, blue] = [color >> 16, (color >> 8) & 255, color & 255];
  return blue > red + 40 && blue > green + 40;
}

/** One row's text as Markdown, from the third column on and without notes. */
function readRow(row: Row, cols: number, withMarks: boolean): string {
  const runs: Array<{ mark: string; text: string }> = [];
  for (let col = 2; col < cols; col += 1) {
    const cell = row.getCell(col);
    if (!cell || cell.getWidth() === 0) continue;
    const chars = cell.getChars() || ' ';
    const last = runs.at(-1);
    if (chars.trim() && isNote(cell)) continue;
    const mark = !withMarks || !chars.trim() ? null : isCode(cell) ? '`' : cell.isBold() ? '**' : '';
    // A blank has no look of its own: it follows the text before it.
    if (last && (mark === null || mark === last.mark)) last.text += chars;
    else runs.push({ mark: mark ?? '', text: chars });
  }
  return runs.map(({ mark, text }) => {
    const body = text.trimEnd();
    return mark && body ? `${mark}${body}${mark}${text.slice(body.length)}` : text;
  }).join('').trimEnd();
}

/** Used by tui-screen: `cols` is the width without a mod's pane. Null when no turn is open or its last text is not on screen. */
export function readLiveText(buffer: Buffer, rowCount: number, cols: number): string | null {
  const rowAt = (index: number) => buffer.getLine(buffer.baseY + index);
  const plain = (index: number) => rowAt(index)?.translateToString(true, 0, cols) ?? '';

  let end = rowCount - 1;
  while (end >= 0 && !WORKING_PATTERN.test(plain(end))) end -= 1;
  if (end < 0) return null;

  for (let start = end - 1; start >= 0; start -= 1) {
    const text = plain(start);
    // The person's own message: Claude has written nothing after it yet.
    if (/^❯\s/.test(text)) return null;
    if (!TEXT_PATTERN.test(text) || PROGRESS_PATTERN.test(text)) continue;
    const first = rowAt(start)?.getCell(2);
    if (!first || isNote(first) || TOOL_PATTERN.test(text.slice(2))) continue;

    const rows = Array.from({ length: end - start }, (_, offset) => start + offset);
    // It ends where a tool, or its result, begins.
    const tool = rows.findIndex((row) => row > start
      && (TEXT_PATTERN.test(plain(row)) || /^\s*⎿/.test(plain(row)) || PROGRESS_PATTERN.test(plain(row))));
    const own = tool < 0 ? rows : rows.slice(0, tool);
    const isTable = own.some((row) => TABLE_PATTERN.test(plain(row)));
    const lines = own.map((row) => { const line = rowAt(row); return line ? readRow(line, cols, !isTable) : ''; });
    if (isTable) return `\`\`\`\n${lines.join('\n').trim()}\n\`\`\``;
    // Claude Code wraps the rows itself: they are joined again, except where a list item starts.
    return lines.reduce((joined, line) => {
      if (!line.trim()) return joined.endsWith('\n\n') ? joined : `${joined.trimEnd()}\n\n`;
      if (!joined || joined.endsWith('\n')) return joined + line;
      return LIST_PATTERN.test(line) ? `${joined}\n${line}` : `${joined} ${line.trim()}`;
    }, '').trim() || null;
  }
  return null;
}
