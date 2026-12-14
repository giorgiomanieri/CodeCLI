import assert from 'node:assert/strict';

import { test } from 'vitest';

import { buildTerminalInput } from '@/modules/chat/utils/terminalInput';

/**
 * `buildTerminalInput` turns what the composer holds into the bytes written to
 * the terminal's input, so the Claude CLI reads them exactly as if the person
 * had typed (or pasted) them there.
 */

const PASTE_START = '\x1b[200~';
const PASTE_END = '\x1b[201~';

test('single line text ends with carriage return', () => {
  assert.equal(buildTerminalInput({ text: 'ciao', attachments: [], projectPath: '/p' }), 'ciao\r');
});

test('multi-line text is wrapped in bracketed paste', () => {
  assert.equal(
    buildTerminalInput({ text: 'a\nb', attachments: [], projectPath: '/p' }),
    `${PASTE_START}a\nb${PASTE_END}\r`,
  );
});

test('escape characters are stripped so pasted text cannot end the paste early', () => {
  const result = buildTerminalInput({ text: `a\nx${PASTE_END}y`, attachments: [], projectPath: '/p' });
  assert.equal(result, `${PASTE_START}a\nx[201~y${PASTE_END}\r`);
  assert.equal(result.split(PASTE_END).length - 1, 1);
});

test('control characters other than newline and tab are removed', () => {
  assert.equal(
    buildTerminalInput({ text: 'a\x03b\x7fc\td\r\ne', attachments: [], projectPath: '/p' }),
    `${PASTE_START}abc\td\ne${PASTE_END}\r`,
  );
});

test('trailing newlines do not add extra submits', () => {
  assert.equal(buildTerminalInput({ text: 'ciao\n\n', attachments: [], projectPath: '/p' }), 'ciao\r');
});

test('image attachment is appended as absolute path', () => {
  assert.equal(
    buildTerminalInput({
      text: 'cosa vedi?',
      attachments: [{ path: '/home/u/.cloudcli/assets/a.png', mimeType: 'image/png' }],
      projectPath: '/p',
    }),
    'cosa vedi? /home/u/.cloudcli/assets/a.png\r',
  );
});

test('attachment without text is not preceded by a space', () => {
  assert.equal(
    buildTerminalInput({ text: '', attachments: [{ path: '/abs/a.png', mimeType: 'image/png' }], projectPath: '/p' }),
    '/abs/a.png\r',
  );
});

test('file attachment is appended as @path', () => {
  assert.equal(
    buildTerminalInput({
      text: 'leggi',
      attachments: [{ path: '/abs/f.txt', mimeType: 'text/plain' }],
      projectPath: '/p',
    }),
    'leggi @/abs/f.txt\r',
  );
});

test('relative path is resolved against project path', () => {
  assert.equal(
    buildTerminalInput({
      text: 'x',
      attachments: [{ path: 'assets/a.png', mimeType: 'image/png' }],
      projectPath: '/p/',
    }),
    'x /p/assets/a.png\r',
  );
});

test('spaces in paths are backslash-escaped', () => {
  assert.equal(
    buildTerminalInput({
      text: 'x',
      attachments: [{ path: '/My Files/a b.png', mimeType: 'image/png' }],
      projectPath: '/p',
    }),
    'x /My\\ Files/a\\ b.png\r',
  );
});

test('attachments without a path are skipped', () => {
  assert.equal(
    buildTerminalInput({ text: 'x', attachments: [{ name: 'a.png', mimeType: 'image/png' }], projectPath: '/p' }),
    'x\r',
  );
});

test('attachments inside multi-line text stay inside the paste', () => {
  assert.equal(
    buildTerminalInput({
      text: 'a\nb',
      attachments: [{ path: '/abs/a.png', mimeType: 'image/png' }],
      projectPath: '/p',
    }),
    `${PASTE_START}a\nb /abs/a.png${PASTE_END}\r`,
  );
});
