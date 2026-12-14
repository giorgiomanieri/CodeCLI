import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createTuiDialogTracker,
  DIALOG_QUIET_CLOSE_MS,
  ENTER_AFTER_TEXT_MS,
} from '@/modules/websocket/services/tui-dialog.js';

import {
  API_KEY_DIALOG,
  BYPASS_PROMPT,
  CONNECTION_DIALOG,
  echoInInputBox,
  FETCH_DIALOG,
  IDLE_PROMPT,
  INVENTED_MENU,
  PERMISSION_DIALOG,
  PLAN_EXIT_DIALOG,
  QUESTION_MENU,
  WORKING,
} from './tui-output.fixture.js';

function trackerWithClock() {
  const clock = { now: 1_000_000 };
  const tracker = createTuiDialogTracker({ now: () => clock.now });
  return { tracker, clock };
}

test('every real selection dialog of claude 2.1.x is seen', () => {
  for (const [name, screen] of Object.entries({
    PERMISSION_DIALOG, FETCH_DIALOG, CONNECTION_DIALOG, API_KEY_DIALOG, PLAN_EXIT_DIALOG,
  })) {
    const tracker = createTuiDialogTracker();
    tracker.push(IDLE_PROMPT);
    assert.equal(tracker.isOpen(), false, name);
    tracker.push(screen);
    assert.equal(tracker.isOpen(), true, name);
  }
});

test('a dialog split across chunks is still seen', () => {
  const tracker = createTuiDialogTracker();
  const half = Math.floor(PERMISSION_DIALOG.length / 2);
  tracker.push(PERMISSION_DIALOG.slice(0, half));
  tracker.push(PERMISSION_DIALOG.slice(half));
  assert.equal(tracker.isOpen(), true);
});

test('strings claude never prints ("Enter to select", "Esc to cancel") open nothing', () => {
  const tracker = createTuiDialogTracker();
  tracker.push(INVENTED_MENU);
  assert.equal(tracker.isOpen(), false);
});

test('a numbered menu with no "Do you want to …?" question is left to the hooks', () => {
  const tracker = createTuiDialogTracker();
  tracker.push(QUESTION_MENU);
  assert.equal(tracker.isOpen(), false);
});

test('a question with no option line in the same render is prose, not a dialog', () => {
  const tracker = createTuiDialogTracker();
  tracker.push('⏺ I renamed the file. Do you want to also update the imports? I can do it next.\r\n');
  tracker.push('  1. Rename the exports\r\n  2. Leave them\r\n');
  assert.equal(tracker.isOpen(), false);
});

test('the prompt footer and the bypass mode line close it', () => {
  const tracker = createTuiDialogTracker();
  tracker.push(PERMISSION_DIALOG);
  tracker.push(IDLE_PROMPT);
  assert.equal(tracker.isOpen(), false);
  tracker.push(PLAN_EXIT_DIALOG);
  assert.equal(tracker.isOpen(), true);
  tracker.push(BYPASS_PROMPT);
  assert.equal(tracker.isOpen(), false);
});

test('a hook event of the session closes it, and the dialog left in the tail does not reopen it', () => {
  const tracker = createTuiDialogTracker();
  tracker.push(PERMISSION_DIALOG);
  tracker.close();
  assert.equal(tracker.isOpen(), false);
  tracker.push(WORKING);
  assert.equal(tracker.isOpen(), false);
});

test('output that stops drawing the dialog closes it after the quiet time', () => {
  const { tracker, clock } = trackerWithClock();
  tracker.push(PERMISSION_DIALOG);
  clock.now += DIALOG_QUIET_CLOSE_MS - 1;
  tracker.push(WORKING);
  assert.equal(tracker.isOpen(), true, 'not yet');
  clock.now += 1;
  tracker.push(WORKING);
  assert.equal(tracker.isOpen(), false, 'a whole turn of work never keeps it open');
});

test('a dialog drawn again and again stays open past the quiet time', () => {
  const { tracker, clock } = trackerWithClock();
  tracker.push(PERMISSION_DIALOG);
  for (let i = 0; i < 4; i += 1) {
    clock.now += DIALOG_QUIET_CLOSE_MS - 1000;
    tracker.push(PERMISSION_DIALOG);
  }
  assert.equal(tracker.isOpen(), true);
});

test("the echo of the person's own text never opens it", () => {
  const tracker = createTuiDialogTracker();
  tracker.push(IDLE_PROMPT);
  const text = "Do you want to proceed? 1. Yes 2. No, and tell Claude what to do differently. Yes, and don't ask again";
  tracker.noteWrite(text);
  tracker.push(echoInInputBox(text));
  assert.equal(tracker.isOpen(), false);
  assert.equal(tracker.isOpenFor('\r'), false);
});

test('the echo is recognised wrapped across the lines of the input box', () => {
  const tracker = createTuiDialogTracker();
  const text = 'Do you want to proceed?\n1. Yes\n2. No';
  tracker.noteWrite(text);
  tracker.push(echoInInputBox(text));
  assert.equal(tracker.isOpen(), false);
});

test("the Enter after a text is judged on the state before that text's echo", () => {
  const { tracker, clock } = trackerWithClock();
  tracker.push(IDLE_PROMPT);
  tracker.noteWrite('hello');
  // Whatever the echo turns into, the Enter that ends the message is not a dialog answer.
  tracker.push(PERMISSION_DIALOG);
  assert.equal(tracker.isOpen(), true);
  assert.equal(tracker.isOpenFor('\r'), false);
  // An Enter long after the text is judged on what the TUI shows now.
  clock.now += ENTER_AFTER_TEXT_MS + 1;
  assert.equal(tracker.isOpenFor('\r'), true);
  // A text write itself is always judged on the current state.
  assert.equal(tracker.isOpenFor('more'), true);
});

test('an Enter after a text written while a dialog was open is still refused', () => {
  const tracker = createTuiDialogTracker();
  tracker.push(PERMISSION_DIALOG);
  tracker.noteWrite('sei bloccato?');
  assert.equal(tracker.isOpenFor('\r'), true);
});
