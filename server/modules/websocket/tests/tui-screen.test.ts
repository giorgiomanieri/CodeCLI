import assert from 'node:assert/strict';
import test from 'node:test';

import { answerTuiDialog, createTuiScreen, readTuiDialog, showsInputPrompt } from '@/modules/websocket/services/tui-screen.js';

import { API_KEY_DIALOG, BYPASS_PROMPT, IDLE_PROMPT, PLAN_EXIT_DIALOG, QUESTION_MENU, TRUST_DIALOG_RAW, WORKING } from './tui-output.fixture.js';

const RULE = '─'.repeat(100);

async function screenOf(...chunks: string[]) {
  const screen = createTuiScreen({ cols: 120, rows: 40 });
  for (const chunk of chunks) {
    const drawn = screen.nextChange(1_000);
    screen.write(chunk);
    await drawn;
  }
  return screen;
}

test('the trust dialog of a new folder is read from what claude 2.1.347 really prints', async () => {
  const { dialog, ready } = (await screenOf(TRUST_DIALOG_RAW)).state();
  assert.equal(ready, false);
  assert.ok(dialog);
  assert.equal(dialog.body[0], 'Accessing workspace:');
  assert.match(dialog.body[2], /^Quick safety check: Is this a project you created or one you trust\?.*folder first\.$/);
  assert.deepEqual(dialog.options, [
    { label: 'No, exit', selected: true },
    { label: 'Yes, I trust this folder', selected: false },
  ]);
});

test('numbered dialogs are read with the highlight where it is', async () => {
  const apiKey = (await screenOf(API_KEY_DIALOG)).state().dialog;
  assert.deepEqual(apiKey?.options.map(({ label, selected }) => [label, selected]), [['Yes', false], ['No (recommended)', true]]);
  const plan = (await screenOf(PLAN_EXIT_DIALOG)).state().dialog;
  assert.equal(plan?.options.length, 3);
  assert.deepEqual(plan?.body, ['Ready to code? Would you like to proceed?']);
  assert.equal((await screenOf(QUESTION_MENU)).state().dialog?.options.length, 3);
});

test('the input prompt and a turn at work are no dialog, and the prompt makes the terminal ready', async () => {
  assert.deepEqual((await screenOf(IDLE_PROMPT)).state(), { ready: true, dialog: null });
  assert.deepEqual((await screenOf(BYPASS_PROMPT)).state(), { ready: true, dialog: null });
  assert.deepEqual((await screenOf(WORKING)).state(), { ready: false, dialog: null });
});

test('a message of several lines in the input box is not a menu', () => {
  const rows = ['● Press Enter to continue', RULE, '❯ 1. Yes', '  2. No', '  enter to confirm', RULE, '  esc to cancel'];
  assert.equal(showsInputPrompt(rows), true);
  assert.equal(readTuiDialog(rows), null);
});

test('a side panel and option descriptions do not end up in the labels', () => {
  const dialog = readTuiDialog([
    'old transcript', RULE, ' Pick one        │ side', '', ' ❯ First         │ panel', '     what it does │', '   Second        │', '',
    ' Enter to confirm · Esc to cancel',
  ]);
  assert.deepEqual(dialog, {
    body: ['Pick one'],
    options: [{ label: 'First', description: 'what it does', selected: true }, { label: 'Second', selected: false }],
  });
});

test('a notice that waits for Enter is a dialog without options', () => {
  assert.deepEqual(readTuiDialog([RULE, ' Login successful.', '', ' Press Enter to continue']), { body: ['Login successful.'], options: [] });
});

/** A trust dialog that moves its highlight as the real one does when an arrow reaches it. */
async function liveDialog({ ignoreArrows = false } = {}) {
  let selected = 0;
  const writes: string[] = [];
  const screen = createTuiScreen({ cols: 100, rows: 20 });
  const draw = () => screen.write(`\x1b[2J\x1b[H${RULE}\r\n Trust?\r\n\r\n${['No, exit', 'Yes, I trust this folder']
    .map((label, index) => ` ${index === selected ? '❯' : ' '} ${label}`).join('\r\n')}\r\n\r\n enter to confirm · esc to cancel`);
  const drawn = screen.nextChange(1_000);
  draw();
  await drawn;
  const write = (keys: string) => {
    writes.push(keys);
    if (!ignoreArrows && keys === '\x1b[B') { selected = 1; draw(); }
  };
  return { screen, write, writes, dialogId: screen.state().dialog?.id ?? '' };
}

test('an answer walks to the option and presses Enter only once it is highlighted', async () => {
  const live = await liveDialog();
  assert.equal(await answerTuiDialog(live.screen, live.write, { dialogId: live.dialogId, optionIndex: 1 }), true);
  assert.deepEqual(live.writes, ['\x1b[B', '\r']);
});

test('Enter is never pressed on another dialog, nor on an option that is not there', async () => {
  const live = await liveDialog();
  assert.equal(await answerTuiDialog(live.screen, live.write, { dialogId: 'dialog-99', optionIndex: 1 }), false);
  assert.equal(await answerTuiDialog(live.screen, live.write, { dialogId: live.dialogId, optionIndex: 7 }), false);
  assert.equal(await answerTuiDialog(live.screen, live.write, { dialogId: live.dialogId, optionIndex: null }), false);
  assert.deepEqual(live.writes, []);
});

test('a highlight that does not move is never confirmed', async () => {
  const stuck = await liveDialog({ ignoreArrows: true });
  const screen = { ...stuck.screen, nextChange: () => Promise.resolve() };
  assert.equal(await answerTuiDialog(screen, stuck.write, { dialogId: stuck.dialogId, optionIndex: 1 }), false);
  assert.equal(stuck.writes.includes('\r'), false);
});

test('the first-run theme picker, which has no footer, is read as a dialog', () => {
  const dialog = readTuiDialog([
    'Welcome to Claude Code v2.1.347',
    '.......█ █   █ █..........................................',
    '',
    " Let's get started.",
    '',
    ' Choose the text style that looks best with your terminal',
    ' To change this later, run /theme',
    '',
    ' ❯ ✔ Auto (match terminal)',
    '     Dark mode',
    '     Light mode',
    '',
    ' ╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    '  1  function greet() {',
    '  Syntax theme: Monokai Extended (ctrl+t to disable)',
  ]);
  assert.deepEqual(dialog?.options.map((option) => option.label), ['Auto (match terminal)', 'Dark mode', 'Light mode']);
  assert.deepEqual(dialog?.body, ["Let's get started.", 'Choose the text style that looks best with your terminal To change this later, run /theme']);
});
