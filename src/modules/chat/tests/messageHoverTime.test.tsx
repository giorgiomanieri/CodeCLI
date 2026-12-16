import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { TranscriptRenderContext } from '@/modules/chat/context/TranscriptRenderContext';
import { formatMessageTime } from '@/modules/chat/utils/messageTime';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { ChatMessage } from '@/shared/types';

afterEach(cleanup);

const at = new Date();
const time = formatMessageTime(at, 'en');
const row = (overrides: Partial<ChatMessage>) => ({ type: 'assistant', content: 'Text', timestamp: at, ...overrides }) as ChatMessage;

const draw = (message: ChatMessage, prevMessage: ChatMessage | null = null, isExporting = false) => render(
  <UiPreferencesProvider>
    <TranscriptRenderContext.Provider value={{ isExporting }}>
      <MessageComponent message={message} prevMessage={prevMessage} createDiff={() => []} provider="claude" showThinking />
    </TranscriptRenderContext.Provider>
  </UiPreferencesProvider>,
);

it.each(['user', 'assistant', 'error'] as const)('shows the time of a %s message under the pointer only, also after another of its kind', (type) => {
  for (const previous of [null, row({ type })]) {
    draw(row({ type }), previous);
    expect(screen.getAllByText(time).length).toBe(1);
    const shown = screen.getByTestId('message-hover-time');
    expect(shown.textContent).toBe(time);
    expect(shown.className).toContain('opacity-0');
    expect(shown.className).toContain('group-hover/message:opacity-100');
    expect(shown.closest('.group\\/message') !== null).toBe(true);
    cleanup();
  }
});

it('puts the time of a reply at its bottom, and in view while the reply goes on below the screen', () => {
  draw(row({}));
  const shown = screen.getByTestId('message-hover-time');
  expect(shown.className).toContain('sticky bottom-2');
  expect(shown.parentElement?.className).toContain('items-end');
});

it('gives a tool call its time as a tooltip, clear of the buttons at the end of the row', () => {
  const { container } = draw(row({ isToolUse: true, toolName: 'Bash', toolInput: '{"command":"ls"}' }));
  expect(container.querySelector('.chat-message')?.getAttribute('title')).toBe(time);
  expect(screen.queryByTestId('message-hover-time') === null).toBe(true);
});

it('keeps the time written in an exported document, which has no pointer', () => {
  draw(row({}), null, true);
  expect(screen.queryByTestId('message-hover-time') === null).toBe(true);
  expect(screen.getAllByText(time).length).toBe(1);
});

it('adds the day to a message of another day, the year to one of another year, and nothing to an unreadable one', () => {
  const now = new Date(2026, 11, 16, 15, 0);
  expect(formatMessageTime(new Date(2026, 11, 16, 9, 5), 'it', now)).toBe('09:05');
  expect(formatMessageTime(new Date(2026, 11, 15, 9, 5), 'it', now)).toMatch(/^15 dic.*09:05$/);
  expect(formatMessageTime(new Date(2025, 11, 15, 9, 5), 'it', now)).toMatch(/2025.*09:05$/);
  expect(formatMessageTime('not a date', 'it', now)).toBe('');
});
