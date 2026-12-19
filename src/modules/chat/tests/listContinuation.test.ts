import assert from 'node:assert/strict';

import { test } from 'vitest';

import { continueList } from '@/modules/chat/utils/listContinuation';

/** The cursor at the end of the text, as after typing it. */
const atEnd = (value: string) => continueList(value, value.length, value.length);

test('a new line after a numbered item starts the next number', () => {
  assert.deepEqual(atEnd('1. pane'), { value: '1. pane\n2. ', cursor: 11 });
  assert.deepEqual(atEnd('Lista:\n9) uova'), { value: 'Lista:\n9) uova\n10) ', cursor: 19 });
});

test('the indent and the space after the number are kept', () => {
  assert.deepEqual(atEnd('  3.  latte'), { value: '  3.  latte\n  4.  ', cursor: 18 });
});

test('a new line on an empty item ends the list and leaves the line blank', () => {
  assert.deepEqual(atEnd('1. pane\n2. '), { value: '1. pane\n', cursor: 8 });
});

test('a new line in the middle of an item carries the rest to the next number', () => {
  assert.deepEqual(continueList('1. pane burro', 7, 7), { value: '1. pane\n2.  burro', cursor: 11 });
});

test('lines that are not numbered items are left alone', () => {
  assert.equal(atEnd('pane'), null);
  assert.equal(atEnd('costa 1.5 euro'), null);
  assert.equal(atEnd('1.5 kg'), null);
  assert.equal(atEnd('1.'), null);
  // A selection is replaced by the new line as usual.
  assert.equal(continueList('1. pane', 3, 7), null);
});

test('a new line after a bulleted item starts another with the same bullet', () => {
  assert.deepEqual(atEnd('- pane'), { value: '- pane\n- ', cursor: 9 });
  assert.deepEqual(atEnd('Spesa:\n  * uova'), { value: 'Spesa:\n  * uova\n  * ', cursor: 20 });
  assert.deepEqual(atEnd('• latte'), { value: '• latte\n• ', cursor: 10 });
});

test('a new line on an empty bullet ends the list', () => {
  assert.deepEqual(atEnd('- pane\n- '), { value: '- pane\n', cursor: 7 });
});

test('a dash that is not a bullet is left alone', () => {
  assert.equal(atEnd('-5 gradi'), null);
  assert.equal(atEnd('---'), null);
});
