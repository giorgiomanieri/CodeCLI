import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { ChatMessage } from '@/shared/types';

afterEach(cleanup);

const row = (overrides: Partial<ChatMessage>) => ({ type: 'assistant', content: 'Text', timestamp: '2026-12-15T10:00:00.000Z', ...overrides }) as ChatMessage;
const reply = row({});
const reasoning = row({ isThinking: true });
const command = row({ isToolUse: true, toolName: 'Bash', toolInput: '{"command":"ls"}' });

const namesAuthor = (message: ChatMessage, prevMessage: ChatMessage | null) => render(
  <UiPreferencesProvider>
    <MessageComponent message={message} prevMessage={prevMessage} createDiff={() => []} provider="claude" showThinking />
  </UiPreferencesProvider>,
).container.querySelector('[data-reply-author]') !== null;

it('names the agent on every reply and reasoning, whatever comes before, and never on a tool call', () => {
  for (const previous of [null, reply, command, reasoning]) {
    expect(namesAuthor(reply, previous)).toBe(true);
    expect(namesAuthor(reasoning, previous)).toBe(true);
    expect(namesAuthor(command, previous)).toBe(false);
  }
});
