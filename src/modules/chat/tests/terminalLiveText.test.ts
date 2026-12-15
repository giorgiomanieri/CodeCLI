import assert from 'node:assert/strict';

import { renderHook } from '@testing-library/react';
import { test } from 'vitest';

import { useTerminalLiveText } from '@/modules/chat/hooks/useTerminalLiveText';
import type { ChatMessage, ShellInputBridge } from '@/shared/types';

const LIVE = 'Creo un solo repository pubblico, `mibeauty-app`, perché serve all\'app.';
const bridge = { subscribe: () => () => undefined, getTuiState: () => ({ ready: true, dialog: null, liveText: LIVE }) } as unknown as ShellInputBridge;
const says = (content: string, extra = {}) => ({ type: 'assistant', content, timestamp: 1, ...extra }) as ChatMessage;

test('the terminal text shows until the transcript has it, whatever its Markdown and its length', () => {
  const view = renderHook(({ messages }: { messages: ChatMessage[] }) => useTerminalLiveText(bridge, messages), { initialProps: { messages: [says('Altro.')] } });
  assert.equal(view.result.current, LIVE);
  view.rerender({ messages: [says('Creo un **solo** [repository](https://x.it) pubblico, `mibeauty-app`, perché serve all\'app e al resto.'), says('', { isToolUse: true })] });
  assert.equal(view.result.current, null);
});

test('a text the transcript has stays hidden however many tools ran after it', () => {
  const tools = Array.from({ length: 60 }, () => says('', { isToolUse: true }));
  assert.equal(renderHook(() => useTerminalLiveText(bridge, [says(LIVE), ...tools])).result.current, null);
});

test('no terminal, no text', () => {
  assert.equal(renderHook(() => useTerminalLiveText(null, [])).result.current, null);
});
