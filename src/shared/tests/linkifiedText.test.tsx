import assert from 'node:assert/strict';

import { cleanup, render } from '@testing-library/react';
import { afterEach, test } from 'vitest';

import '@/modules/i18n';
import { LinkifiedText, isWebUrl } from '@/shared/ui/LinkifiedText';
import { Markdown } from '@/modules/chat/transcript/Markdown';

afterEach(cleanup);

const links = (container: HTMLElement) =>
  [...container.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.getAttribute('target')]);

test('plain text gets its addresses as links for a new window, without the full stop after them', () => {
  const { container } = render(<LinkifiedText text={'Guarda https://example.com/a?b=1. E poi (https://x.org/y), fine'} />);
  assert.deepEqual(links(container), [['https://example.com/a?b=1', '_blank'], ['https://x.org/y', '_blank']]);
  assert.equal(container.textContent, 'Guarda https://example.com/a?b=1. E poi (https://x.org/y), fine');
});

test('text without addresses stays as it is', () => {
  const { container } = render(<LinkifiedText text="niente qui" />);
  assert.equal(container.querySelectorAll('a').length, 0);
  assert.equal(container.textContent, 'niente qui');
});

test('an address written as inline code in a reply is a link too', () => {
  const { container } = render(<Markdown>{'Apri `https://github.com/o/r/releases` e anche https://example.com'}</Markdown>);
  assert.deepEqual(links(container), [['https://github.com/o/r/releases', '_blank'], ['https://example.com', '_blank']]);
  assert.ok(container.querySelector('a > code'));
});

test('isWebUrl takes one whole address only', () => {
  assert.equal(isWebUrl('https://a.b/c'), true);
  assert.equal(isWebUrl('npm run build'), false);
  assert.equal(isWebUrl('https://a.b e altro'), false);
});
