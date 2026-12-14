import assert from 'node:assert/strict';
import test from 'node:test';

import { createTuiDialogTracker } from '@/modules/websocket/services/tui-dialog.js';

import { IDLE_PROMPT, PERMISSION_DIALOG, QUESTION_MENU, WORKING } from './tui-output.fixture.js';

test('a permission dialog is seen as a selection dialog', () => {
  const tracker = createTuiDialogTracker();
  tracker.push(IDLE_PROMPT);
  assert.equal(tracker.isOpen(), false);
  tracker.push(PERMISSION_DIALOG);
  assert.equal(tracker.isOpen(), true);
});

test('a question menu is seen as a selection dialog, even split across chunks', () => {
  const tracker = createTuiDialogTracker();
  const half = Math.floor(QUESTION_MENU.length / 2);
  tracker.push(QUESTION_MENU.slice(0, half));
  tracker.push(QUESTION_MENU.slice(half));
  assert.equal(tracker.isOpen(), true);
});

test('the dialog counts as closed once the prompt or the working line is back', () => {
  const tracker = createTuiDialogTracker();
  tracker.push(PERMISSION_DIALOG);
  tracker.push(WORKING);
  assert.equal(tracker.isOpen(), false);
  tracker.push(QUESTION_MENU);
  assert.equal(tracker.isOpen(), true);
  tracker.push(IDLE_PROMPT);
  assert.equal(tracker.isOpen(), false);
});

test('a reply that merely asks "Do you want to" in prose is not a dialog', () => {
  const tracker = createTuiDialogTracker();
  tracker.push('⏺ I renamed the file. Do you want to also update the imports? I can do it next.\r\n');
  assert.equal(tracker.isOpen(), false);
});
