import assert from 'node:assert/strict';

import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';
import type { ReactNode } from 'react';

import '@/modules/i18n';
import { TranscriptSessionContext } from '@/modules/chat/context/TranscriptSessionContext';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import SessionImagePreviews from '@/modules/chat/transcript/SessionImagePreviews';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import { resetUserPreferences, writeUserPreference } from '@/shared/userSettings';
import type { ChatMessage } from '@/shared/types';

const sessionImage = vi.fn();
const readFileBlob = vi.fn();
vi.mock('@/shared/api', async (importOriginal) => {
  const original = await importOriginal<{ api: Record<string, unknown> }>();
  return {
    ...original,
    api: {
      ...original.api,
      sessionImage: (...args: unknown[]) => sessionImage(...args),
      readFileBlob: (...args: unknown[]) => readFileBlob(...args),
    },
  };
});

// jsdom has no object URLs; each blob gets a URL naming the path it was for.
let objectUrlCount = 0;
URL.createObjectURL = vi.fn(() => `blob:image-${objectUrlCount++}`);
URL.revokeObjectURL = vi.fn();

const okImage = () => ({ ok: true, blob: async () => new Blob(['png']) });

beforeEach(() => {
  localStorage.clear();
  resetUserPreferences();
  sessionImage.mockReset();
  readFileBlob.mockReset();
  objectUrlCount = 0;
});

const inSession = (node: ReactNode, sessionId: string | null = 'session-1') => (
  <UiPreferencesProvider>
    <TranscriptSessionContext.Provider value={{ sessionId }}>{node}</TranscriptSessionContext.Provider>
  </UiPreferencesProvider>
);

test('each path becomes a thumbnail fetched through the session images route', async () => {
  sessionImage.mockResolvedValue(okImage());

  const { findAllByRole } = render(inSession(<SessionImagePreviews paths={['C:/shots/before.png', 'out/after.png']} />));

  const images = await findAllByRole('img');
  assert.equal(images.length, 2);
  assert.deepEqual(sessionImage.mock.calls.map((call) => call.slice(0, 2)), [
    ['session-1', 'C:/shots/before.png'],
    ['session-1', 'out/after.png'],
  ]);
});

test('an image that cannot be loaded says so and names its path', async () => {
  sessionImage.mockResolvedValue({ ok: false, blob: async () => new Blob() });

  const { findByText, getByText, queryByRole } = render(inSession(<SessionImagePreviews paths={['D:/gone/x.webp']} />));

  await findByText('Image unavailable');
  getByText('D:/gone/x.webp');
  assert.equal(queryByRole('img'), null);
});

test('under a tool call an image that is not there is left out', async () => {
  sessionImage.mockImplementation(async (_session: string, path: string) => (path === 'out/a.png' ? okImage() : { ok: false }));

  const { findAllByRole, queryByText, rerender, queryByRole } = render(inSession(<SessionImagePreviews paths={['out/a.png', 'out/gone.png']} hideMissing />));
  assert.equal((await findAllByRole('img')).length, 1);
  await waitFor(() => assert.equal(queryByText('Image unavailable'), null));

  rerender(inSession(<SessionImagePreviews paths={['out/gone.png']} hideMissing />));
  // A boolean: printing the element in a failed comparison would walk the whole page and fill the memory.
  await waitFor(() => assert.ok(queryByRole('group') === null));
});

test('a thumbnail opens a larger view that steps through the images and closes on Escape', async () => {
  sessionImage.mockResolvedValue(okImage());

  const { findAllByRole, getByRole, queryByRole } = render(
    inSession(<SessionImagePreviews paths={['a.png', 'b.png', 'c.png']} />),
  );
  const thumbnails = await findAllByRole('button', { name: /Expand/ });
  fireEvent.click(thumbnails[0]);

  const dialog = getByRole('dialog');
  assert.match(dialog.textContent ?? '', /1 \/ 3/);
  fireEvent.keyDown(document, { key: 'ArrowRight' });
  assert.match(getByRole('dialog').textContent ?? '', /2 \/ 3/);
  fireEvent.click(getByRole('button', { name: 'Previous image' }));
  assert.match(getByRole('dialog').textContent ?? '', /1 \/ 3/);
  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(queryByRole('dialog'), null);
});

test('outside a session there is nothing to fetch from', () => {
  const { container } = render(inSession(<SessionImagePreviews paths={['a.png']} />, null));

  assert.equal(container.textContent, '');
  assert.equal(sessionImage.mock.calls.length, 0);
});

const reply = (content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  type: 'assistant',
  content,
  timestamp: '2026-12-14T10:00:00.000Z',
  ...extra,
});

const renderReply = (message: ChatMessage) => render(inSession(
  <MessageComponent message={message} prevMessage={null} createDiff={() => []} provider="claude" />,
));

test('a reply that names images shows them under the text, without repeating one markdown draws inline', async () => {
  sessionImage.mockResolvedValue(okImage());
  readFileBlob.mockResolvedValue(okImage());

  const { findByRole } = renderReply(reply('![inline](out/b.png)\n\nPrima e dopo: `C:/shots/a.png` e out/b.png'));

  await findByRole('group', { name: 'Image previews' });
  await waitFor(() => assert.equal(sessionImage.mock.calls.length, 1));
  assert.deepEqual(sessionImage.mock.calls[0].slice(0, 2), ['session-1', 'C:/shots/a.png']);
});

test('the strip waits for the reply to finish streaming', () => {
  const { queryByRole } = renderReply(reply('Ecco C:/shots/a.png', { isStreaming: true }));

  assert.equal(queryByRole('group', { name: 'Image previews' }), null);
});

test('turning the preference off hides the strip', () => {
  writeUserPreference('uiPreferences', { chatImagePreviews: false });

  const { queryByRole } = renderReply(reply('Ecco C:/shots/a.png'));

  assert.equal(queryByRole('group', { name: 'Image previews' }), null);
  assert.equal(sessionImage.mock.calls.length, 0);
});
