import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ToolRenderer } from '@/modules/chat/tools/ToolRenderer';
import { createCachedDiffCalculator } from '@/modules/chat/utils/messageTransforms';

const createDiff = createCachedDiffCalculator();

// `normalizedToChatMessages` serializes tool arguments, so every renderer in
// the app receives a JSON string here — never the object literal it is easier
// to write in a test. Building these through one helper keeps the fixtures honest.
const serializeToolInput = (toolInput: Record<string, unknown>) =>
  JSON.stringify(toolInput, null, 2);

const render = (toolName: string, toolInput: Record<string, unknown>) =>
  renderToStaticMarkup(
    React.createElement(ToolRenderer, {
      toolName,
      toolInput: serializeToolInput(toolInput),
      mode: 'input' as const,
      createDiff,
    }),
  );

// The counts live in the collapsible header, which stays rendered (and sticky)
// whether or not the diff below it is expanded — that is the whole point, since
// these rows are collapsed by default.
describe('diff stats in the tool header', () => {
  it('shows added and removed counts for an Edit', () => {
    const markup = render('Edit', {
      file_path: '/tmp/demo/math.js',
      old_string: 'const a = 1;\nconst b = 2;\nconst c = 3;',
      new_string: 'const a = 1;\nconst b = 20;\nconst c = 3;\nconst d = 4;',
    });

    // Matched with the surrounding tags: '-1' on its own also appears inside
    // Tailwind class names like `-mx-1`.
    expect(markup).toContain('>+2</span>');
    expect(markup).toContain('>-1</span>');
    expect(markup).toContain('2 lines added, 1 removed');
  });

  it('shows only additions for a Write, because the file did not exist', () => {
    const markup = render('Write', {
      file_path: '/tmp/demo/new.js',
      content: 'one\ntwo\nthree',
    });

    expect(markup).toContain('>+3</span>');
    expect(markup).not.toMatch(/>-\d+<\/span>/);
    expect(markup).toContain('3 lines added, 0 removed');
  });

  it('shows nothing for an edit that replaces text with itself', () => {
    const markup = render('Edit', {
      file_path: '/tmp/demo/math.js',
      old_string: 'unchanged',
      new_string: 'unchanged',
    });

    expect(markup).not.toContain('lines added');
  });

  it('leaves tools that render no diff without a stats badge', () => {
    const markup = render('Read', { file_path: '/tmp/demo/math.js' });

    expect(markup).not.toContain('lines added');
  });
});
