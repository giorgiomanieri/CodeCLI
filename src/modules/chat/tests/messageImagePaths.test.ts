import { describe, expect, test } from 'vitest';

import { collectMessageImagePaths, extractImagePaths } from '@/modules/chat/utils/messageImagePaths';
import type { ChatMessage } from '@/shared/types';

/**
 * Claude names the images it makes (screenshots, renders, before/after
 * comparisons) by path in its replies and tool calls. These are the paths the
 * chat shows as thumbnails under the message.
 */

describe('image paths found in text', () => {
  test('absolute Windows paths, with either separator', () => {
    expect(extractImagePaths('Salvato in C:\\work\\shots\\before.png e D:/a/b.JPG.'))
      .toEqual(['C:\\work\\shots\\before.png', 'D:/a/b.JPG']);
  });

  test('absolute POSIX paths and project-relative paths', () => {
    expect(extractImagePaths('see /tmp/out/diff.webp, then out/shot.jpeg and ./img/a.gif or logo.png'))
      .toEqual(['/tmp/out/diff.webp', 'out/shot.jpeg', './img/a.gif', 'logo.png']);
  });

  test('a path in backticks may contain spaces', () => {
    expect(extractImagePaths('Ecco: `C:\\My Shots\\x.png`')).toEqual(['C:\\My Shots\\x.png']);
  });

  test('a markdown link target counts', () => {
    expect(extractImagePaths('[prima](D:/a/prima.png) e [dopo](<out/dopo 2.png>)'))
      .toEqual(['D:/a/prima.png', 'out/dopo 2.png']);
  });

  test('a file:// URL is read as its path; web URLs are not files', () => {
    expect(extractImagePaths('file:///C:/x/y.png and https://example.com/a.png')).toEqual(['C:/x/y.png']);
  });

  test('only png, jpg, jpeg, gif and webp count, and only as the end of the name', () => {
    expect(extractImagePaths('logo.svg notes.txt foo.png.bak archive.pngx')).toEqual([]);
  });

  test('each path is listed once', () => {
    expect(extractImagePaths('`out/a.png` e poi out/a.png e out\\a.png')).toEqual(['out/a.png']);
  });
});

const assistant = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  type: 'assistant',
  content,
  timestamp: '2026-12-14T10:00:00.000Z',
  ...extra,
});

describe('image paths of a message', () => {
  test('an image markdown already draws inline is not repeated', () => {
    expect(collectMessageImagePaths(assistant('![prima](./out/a.png)\n\nConfronta out/a.png con out/b.png')))
      .toEqual(['out/b.png']);
  });

  test('at most six', () => {
    const text = Array.from({ length: 9 }, (_, index) => `shot${index}.png`).join(' ');
    expect(collectMessageImagePaths(assistant(text))).toHaveLength(6);
  });

  test('a tool call contributes its file path input and its result', () => {
    const message = assistant('', {
      isToolUse: true,
      toolName: 'Read',
      toolInput: { file_path: 'C:/x/shot.png', limit: 10 },
      toolResult: { content: 'Saved /tmp/r.png', isError: false },
    });
    expect(collectMessageImagePaths(message)).toEqual(['C:/x/shot.png', '/tmp/r.png']);
  });

  test('the bare names of a folder listing come after the paths that say their folder', () => {
    const message = assistant('', {
      isToolUse: true,
      toolName: 'Bash',
      toolInput: { command: 'ls art' },
      toolResult: { content: 'wheel_0.png\nwheel_0.png.meta\n-rw-r--r-- 1 me 38 Dec 1 00:42 wheel_1.png\nsaved out/shot.png', isError: false },
    });
    expect(collectMessageImagePaths(message)).toEqual(['out/shot.png', 'wheel_0.png', 'wheel_1.png']);
  });

  test('a failed tool result is not a picture of anything', () => {
    const message = assistant('', {
      isToolUse: true,
      toolName: 'Bash',
      toolInput: { command: 'ls' },
      toolResult: { content: 'ls: cannot access /tmp/r.png', isError: true },
    });
    expect(collectMessageImagePaths(message)).toEqual([]);
  });

  test('a picture the person attached is not shown again as one of Claude', () => {
    const photo = 'C:\\Users\\me\\.codecli\\assets\\1797-27-photo.jpg';
    expect(collectMessageImagePaths(assistant(`La copia è \`${photo}\`, il disegno out/a.png`))).toEqual(['out/a.png']);
    expect(collectMessageImagePaths(assistant('', { isToolUse: true, toolName: 'Read', toolInput: { file_path: photo } }))).toEqual([]);
  });

  test('user turns and thinking are left alone', () => {
    expect(collectMessageImagePaths({ type: 'user', content: 'C:/x/mine.png', timestamp: 0 })).toEqual([]);
    expect(collectMessageImagePaths(assistant('C:/x/idea.png', { isThinking: true }))).toEqual([]);
  });
});
