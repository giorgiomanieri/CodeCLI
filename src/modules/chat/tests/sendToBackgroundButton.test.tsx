import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import ToolGroupContainer from '@/modules/chat/transcript/ToolGroupContainer';
import SendToBackgroundButton from '@/modules/chat/transcript/SendToBackgroundButton';
import { RunningToolContext } from '@/modules/chat/context/RunningToolContext';
import type { ChatMessage, ToolGroupItem } from '@/shared/types';

const call = (toolId: string) => ({ type: 'assistant', timestamp: '2026-01-01T00:00:00.000Z', isToolUse: true, toolName: 'Bash', toolInput: { command: toolId }, toolId }) as unknown as ChatMessage;
const button = () => screen.queryByRole('button', { name: i18n.t('claudeStatus.sendToBackground', { ns: 'chat' }) }) as HTMLButtonElement | null;

afterEach(() => { cleanup(); vi.useRealTimers(); });

test('the button is on the row of the running call alone', () => {
  const { rerender } = render(<SendToBackgroundButton messages={[call('a')]} />);
  expect(button()).toBeNull();
  const running = { toolId: 'b', sendToBackground: () => {} };
  rerender(<RunningToolContext.Provider value={running}><SendToBackgroundButton messages={[call('a')]} /></RunningToolContext.Provider>);
  expect(button()).toBeNull();
  rerender(<RunningToolContext.Provider value={running}><SendToBackgroundButton messages={[call('b')]} /></RunningToolContext.Provider>);
  expect(button()).toBeTruthy();
});

test('a press on a row of several calls is sent once and does not open the row; then it can be asked again', () => {
  vi.useFakeTimers();
  const sendToBackground = vi.fn();
  const group = { toolName: 'Bash', preview: 'npm test', timestamp: '', messages: [call('a'), call('b')] } as unknown as ToolGroupItem;
  render(
    <RunningToolContext.Provider value={{ toolId: 'b', sendToBackground }}>
      <ToolGroupContainer group={group} prevMessage={null} createDiff={() => []} getMessageKey={(message) => message.toolId ?? ''} provider="claude" />
    </RunningToolContext.Provider>,
  );
  fireEvent.click(button()!);
  fireEvent.click(button()!);
  expect(sendToBackground).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /npm test/ }).getAttribute('aria-expanded')).toBe('false');
  act(() => { vi.advanceTimersByTime(4000); });
  expect(button()!.disabled).toBe(false);
});
