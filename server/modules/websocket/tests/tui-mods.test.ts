import assert from 'node:assert/strict';
import test from 'node:test';

import { createTuiScreen } from '@/modules/websocket/services/tui-screen.js';

const COLS = 60;
const PANE_COL = 40;
const paneRows = ['                 ✕', '\x1b[38;2;70;167;88mTitolo\x1b[39m', '[ Hide ]'];

/** A screen as Claude Code draws it with a mod's pane on the right and a band above the prompt. */
function drawScreen(left: string[]): string {
  const rows = Array.from({ length: 12 }, (_, row) => {
    const pane = row < 9 ? `\x1b[${row + 1};${PANE_COL + 1}H│${paneRows[row] ?? ''}` : '';
    return `\x1b[${row + 1};1H${left[row] ?? ''}${pane}`;
  });
  return `\x1b[?1003h\x1b[?1006h${rows.join('')}`;
}

async function screenOf(left: string[]) {
  const screen = createTuiScreen({ cols: COLS, rows: 12 });
  const drawn = screen.nextChange(1000);
  screen.write(drawScreen(left));
  await drawn;
  return screen;
}

test('the pane and the bands of the mods are read apart from the conversation, with their colours', async () => {
  const left = ['Conversazione', '', '', '', '', '', '', '', 'cache-tax · warm                 [-]', '─'.repeat(COLS), '❯ ', '─'.repeat(COLS)];
  const screen = await screenOf(left);
  const { pane, bands } = screen.mods();
  assert.deepEqual([pane?.row, pane?.col, pane?.rows.length], [0, PANE_COL + 1, 3]);
  assert.deepEqual(pane?.rows[1], [{ text: 'Titolo', fg: '#46a758' }]);
  assert.equal(bands?.row, 8);
  assert.match(bands?.rows[0].map((run) => run.text).join('') ?? '', /^cache-tax · warm +\[-\]$/);
  assert.equal(screen.mouseInput(PANE_COL + 1, 2, 'click'), '\x1b[<0;42;3M\x1b[<0;42;3m');
  assert.equal(screen.mouseInput(COLS, 2, 'click'), null);
  screen.dispose();
});

test('a table of the conversation is not a pane, and a program without the mouse gets no clicks', async () => {
  const screen = createTuiScreen({ cols: COLS, rows: 12 });
  const drawn = screen.nextChange(1000);
  screen.write(['│ a │', '│ b │', '│ c │'].join('\r\n'));
  await drawn;
  assert.deepEqual(screen.mods(), { pane: null, bands: null });
  assert.equal(screen.mouseInput(1, 1, 'click'), null);
  screen.dispose();
});
