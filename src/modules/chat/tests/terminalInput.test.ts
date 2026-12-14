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

test('single line text is written as typed, without Enter', () => {
  assert.equal(buildTerminalInput({ text: 'ciao', attachments: [], projectPath: '/p' }), 'ciao');
});

test('multi-line text is wrapped in bracketed paste', () => {
  assert.equal(
    buildTerminalInput({ text: 'a\nb', attachments: [], projectPath: '/p' }),
    `${PASTE_START}a\nb${PASTE_END}`,
  );
});

test('escape characters are stripped so pasted text cannot end the paste early', () => {
  const result = buildTerminalInput({ text: `a\nx${PASTE_END}y`, attachments: [], projectPath: '/p' });
  assert.equal(result, `${PASTE_START}a\nx[201~y${PASTE_END}`);
  assert.equal(result.split(PASTE_END).length - 1, 1);
});

test('control characters other than newline and tab are removed', () => {
  assert.equal(
    buildTerminalInput({ text: 'a\x03b\x7fc\td\r\ne', attachments: [], projectPath: '/p' }),
    `${PASTE_START}abc\td\ne${PASTE_END}`,
  );
});

test('trailing newlines are dropped', () => {
  assert.equal(buildTerminalInput({ text: 'ciao\n\n', attachments: [], projectPath: '/p' }), 'ciao');
});

test('image attachment is appended as absolute path inside a paste', () => {
  // The CLI turns an image path into an attachment when it arrives as a paste.
  assert.equal(
    buildTerminalInput({
      text: 'cosa vedi?',
      attachments: [{ path: '/home/u/.cloudcli/assets/a.png', mimeType: 'image/png' }],
      projectPath: '/p',
    }),
    `${PASTE_START}cosa vedi? /home/u/.cloudcli/assets/a.png${PASTE_END}`,
  );
});

test('attachment without text is not preceded by a space', () => {
  assert.equal(
    buildTerminalInput({ text: '', attachments: [{ path: '/abs/a.png', mimeType: 'image/png' }], projectPath: '/p' }),
    `${PASTE_START}/abs/a.png${PASTE_END}`,
  );
});

test('file attachment is appended as @path', () => {
  assert.equal(
    buildTerminalInput({
      text: 'leggi',
      attachments: [{ path: '/abs/f.txt', mimeType: 'text/plain' }],
      projectPath: '/p',
    }),
    `${PASTE_START}leggi @/abs/f.txt${PASTE_END}`,
  );
});

test('relative path is resolved against project path', () => {
  assert.equal(
    buildTerminalInput({
      text: 'x',
      attachments: [{ path: 'assets/a.png', mimeType: 'image/png' }],
      projectPath: '/p/',
    }),
    `${PASTE_START}x /p/assets/a.png${PASTE_END}`,
  );
});

test('spaces in paths are backslash-escaped', () => {
  assert.equal(
    buildTerminalInput({
      text: 'x',
      attachments: [{ path: '/My Files/a b.png', mimeType: 'image/png' }],
      projectPath: '/p',
    }),
    `${PASTE_START}x /My\\ Files/a\\ b.png${PASTE_END}`,
  );
});

test('attachments without a path are skipped', () => {
  assert.equal(
    buildTerminalInput({ text: 'x', attachments: [{ name: 'a.png', mimeType: 'image/png' }], projectPath: '/p' }),
    'x',
  );
});

test('attachments inside multi-line text stay inside the paste', () => {
  assert.equal(
    buildTerminalInput({
      text: 'a\nb',
      attachments: [{ path: '/abs/a.png', mimeType: 'image/png' }],
      projectPath: '/p',
    }),
    `${PASTE_START}a\nb /abs/a.png${PASTE_END}`,
  );
});
