import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { expect, test, vi } from 'vitest';

import '@/modules/i18n';
import MobileOpenQuestion from '@/modules/chat/composer/MobileOpenQuestion';
import { MobileChatContext } from '@/modules/chat/context/MobileChatContext';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import type { ChatMessage } from '@/shared/types';

const userMessage = { type: 'user', content: 'ciao **mondo**', timestamp: '2026-12-16T08:00:00Z', transcriptAnchorId: 'a1' } as unknown as ChatMessage;

const renderMessage = (isMobile: boolean, onEditMessage = vi.fn()) => {
  render(
    <MobileChatContext.Provider value={isMobile}>
      <MessageComponent message={userMessage} prevMessage={null} createDiff={() => []} provider="claude" onEditMessage={onEditMessage} />
    </MobileChatContext.Provider>,
  );
  return onEditMessage;
};

test('on a phone copying is one tap and the other message actions are in a sheet', async () => {
  const onEditMessage = renderMessage(true);
  expect(screen.queryAllByRole('button', { name: 'Copy message' })).toHaveLength(1);
  expect(screen.queryAllByRole('button', { name: 'Edit and resend' })).toHaveLength(0);

  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit and resend' }));
  await vi.waitFor(() => expect(onEditMessage).toHaveBeenCalledTimes(1));
  expect(screen.queryAllByRole('dialog')).toHaveLength(0);
});

test('elsewhere the message keeps its own buttons', () => {
  renderMessage(false);
  expect(screen.queryAllByRole('button', { name: 'Edit and resend' })).toHaveLength(1);
  expect(screen.queryAllByRole('button', { name: 'More' })).toHaveLength(0);
});

/** A transcript 2000px long in a 500px window, `distance` from its end. */
const scrollerAt = (distance: number) => {
  const scroller = document.createElement('div');
  Object.defineProperties(scroller, { scrollHeight: { value: 2000 }, clientHeight: { value: 500 } });
  scroller.scrollTop = 1500 - distance;
  const ref = createRef<HTMLDivElement>() as { current: HTMLDivElement };
  ref.current = scroller;
  return ref;
};
const moveTo = (ref: { current: HTMLDivElement }, distance: number) => {
  ref.current.scrollTop = 1500 - distance;
  fireEvent.scroll(ref.current);
};
const isFolded = () => screen.queryAllByRole('button', { expanded: false }).length === 1;

test('the question folds while reading further up, and opens again only at the very end', () => {
  const ref = scrollerAt(0);
  render(
    <MobileOpenQuestion
      question={{ id: 'q', text: 'Procedo?', options: 'yes-no' }}
      onAnswer={async () => {}}
      onDismiss={() => {}}
      scrollContainerRef={ref}
      isInputFocused={false}
      onScrollToBottom={() => {}}
    />,
  );
  expect(isFolded()).toBe(false);
  moveTo(ref, 60);
  expect(isFolded()).toBe(false);
  moveTo(ref, 400);
  expect(isFolded()).toBe(true);
  // Near the end but not there: opening here would move the end away and fold it again.
  moveTo(ref, 60);
  expect(isFolded()).toBe(true);
  moveTo(ref, 0);
  expect(isFolded()).toBe(false);

  moveTo(ref, 400);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(screen.queryAllByRole('button', { name: 'Yes' })).toHaveLength(1);
  cleanup();
});
