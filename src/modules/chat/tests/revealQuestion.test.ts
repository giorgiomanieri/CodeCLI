import assert from 'node:assert/strict';

import { afterEach, beforeEach, test, vi } from 'vitest';

import { revealQuestion } from '@/modules/chat/utils/revealQuestion';

/**
 * "Go to the question" only scrolled to the end of the chat: with the end
 * already on screen nothing moved, and nothing said where the question was.
 */

let scrolledTo: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  scrolledTo = [];
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolledTo.push(this.textContent ?? ''); };
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16));
});

afterEach(() => {
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const chat = (html: string) => {
  const container = document.createElement('div');
  container.innerHTML = `<div data-message-timestamp="1"><p>An older one?</p></div><div data-message-timestamp="2"><p>Sent at the same moment?</p></div><div data-message-timestamp="2">${html}</div>`;
  return container;
};

test('goes to the paragraph that asks and flashes it, not to the end of the message', () => {
  const container = chat('<div>Done.</div><div>Which one <strong>did you click?</strong></div><p>Run <code>a ? b</code> or see https://x.it/?q=1.</p>');
  revealQuestion(container, 2);
  vi.advanceTimersByTime(50);
  assert.deepEqual(scrolledTo, ['Which one did you click?']);
  assert.equal(container.querySelector('.search-highlight-flash')?.textContent, 'Which one did you click?');
  vi.advanceTimersByTime(5000);
  assert.equal(container.querySelectorAll('.search-highlight-flash').length, 0);
});

test('a row whose text is not mounted yet is brought near, then searched', () => {
  const container = chat('');
  revealQuestion(container, 2);
  vi.advanceTimersByTime(20);
  assert.deepEqual(scrolledTo, ['']);
  container.lastElementChild!.innerHTML = '<p>Shall I?</p>';
  vi.advanceTimersByTime(50);
  assert.equal(scrolledTo.at(-1), 'Shall I?');
});
