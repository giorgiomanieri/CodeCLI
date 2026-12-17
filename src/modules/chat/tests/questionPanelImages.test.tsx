import assert from 'node:assert/strict';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { MobileChatContext } from '@/modules/chat/context/MobileChatContext';
import { RecentImagesContext } from '@/modules/chat/context/RecentImagesContext';
import { TranscriptSessionContext } from '@/modules/chat/context/TranscriptSessionContext';
import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import type { PendingPermissionRequest } from '@/shared/types';

const sessionImage = vi.fn();
vi.mock('@/shared/api', async (importOriginal) => {
  const original = await importOriginal<{ api: Record<string, unknown> }>();
  return { ...original, api: { ...original.api, sessionImage: (...args: unknown[]) => sessionImage(...args) } };
});
URL.createObjectURL = vi.fn(() => 'blob:image');
URL.revokeObjectURL = vi.fn();

const okImage = () => ({ ok: true, blob: async () => new Blob(['png']) });
const options = [{ label: 'Yes' }, { label: 'No' }];
const IMAGE = 'C:/r/day.png';

const renderPanel = (questions: unknown[], { mobile = false, recent = [] as string[] } = {}) => {
  const onDecision = vi.fn();
  const request = { requestId: 'q1', toolName: 'AskUserQuestion', sessionId: 's1', input: { questions } } as unknown as PendingPermissionRequest;
  render(
    <MobileChatContext.Provider value={mobile}>
      <TranscriptSessionContext.Provider value={{ sessionId: 's1' }}>
        <RecentImagesContext.Provider value={recent}>
          <AskUserQuestionPanel request={request} onDecision={onDecision} />
        </RecentImagesContext.Provider>
      </TranscriptSessionContext.Provider>
    </MobileChatContext.Provider>,
  );
  return onDecision;
};
const thumbnail = () => screen.findByRole('button', { name: new RegExp(`${IMAGE}`) });

beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionImage.mockReset();
  sessionImage.mockResolvedValue(okImage());
});
afterEach(() => { vi.useRealTimers(); cleanup(); });

test('the image of a question opens in the viewer, and again from the next question about it', async () => {
  renderPanel([{ question: `Good light? \`${IMAGE}\``, options }, { question: 'And the shadows?', options }]);

  screen.getByText('Good light? day.png');
  fireEvent.click(await thumbnail());
  assert.ok(screen.queryByTestId('image-zoom-stage') !== null);
  fireEvent.click(screen.getByRole('button', { name: 'Close image preview' }));
  assert.ok(screen.queryByTestId('image-zoom-stage') === null);

  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  screen.getByText('And the shadows?');
  fireEvent.click(await thumbnail());
  assert.ok(screen.queryByTestId('image-zoom-stage') !== null);
  assert.equal(screen.queryByText('Recent images'), null);
});

test('keys pressed on the image or in its viewer do not answer the question', async () => {
  const onDecision = renderPanel([{ question: `Good? ${IMAGE}`, options }]);
  const button = await thumbnail();
  fireEvent.keyDown(button, { key: 'Enter' });
  fireEvent.click(button);
  fireEvent.keyDown(screen.getByRole('button', { name: 'Close image preview' }), { key: 'Enter' });
  assert.equal(onDecision.mock.calls.length, 0);
});

test('a question that names no image shows the recent ones, saying so', async () => {
  renderPanel([{ question: 'Do you like it?', options }], { recent: [IMAGE] });
  await thumbnail();
  screen.getByText('Recent images');
});

test('recent images that cannot be loaded leave no label behind', async () => {
  vi.useFakeTimers();
  sessionImage.mockResolvedValue({ ok: false });
  renderPanel([{ question: 'Do you like it?', options }], { recent: [IMAGE] });
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  assert.equal(screen.queryByText('Recent images'), null);
});

test('an image the saved conversation does not name yet is asked for again', async () => {
  vi.useFakeTimers();
  sessionImage.mockResolvedValueOnce({ ok: false });
  renderPanel([{ question: `Good? ${IMAGE}`, options }]);
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  assert.equal(sessionImage.mock.calls.length, 2);
  assert.ok(screen.queryByRole('button', { name: new RegExp(IMAGE) }) !== null);
});

test('on a phone the question covers the screen; minimized, it keeps the picks', async () => {
  const onDecision = renderPanel([{ question: 'Which way?', options }], { mobile: true });
  assert.ok(screen.getByRole('dialog', { name: 'Which way?' }).className.includes('fixed'));
  fireEvent.click(screen.getByText('No'));

  fireEvent.click(screen.getByRole('button', { name: 'Minimize' }));
  assert.ok(screen.queryByRole('dialog') === null);
  assert.equal(screen.queryByText('Yes'), null);

  fireEvent.click(screen.getByRole('button', { name: /Open question/ }));
  assert.ok(screen.queryByRole('dialog') !== null);
  fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
  await waitFor(() => assert.equal(onDecision.mock.calls.length, 1));
  assert.deepEqual(onDecision.mock.calls[0][1].updatedInput.answers, { 'Which way?': 'No' });
});

test('on a computer the question stays above the input', () => {
  renderPanel([{ question: 'Which way?', options }]);
  assert.ok(screen.queryByRole('dialog') === null);
  assert.equal(screen.queryByRole('button', { name: 'Minimize' }), null);
});
