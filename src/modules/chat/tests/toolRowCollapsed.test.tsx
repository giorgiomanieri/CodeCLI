import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { test } from 'vitest';

import { ToolRenderer } from '@/modules/chat/tools/ToolRenderer';
import ToolGroupContainer from '@/modules/chat/transcript/ToolGroupContainer';
import type { ToolGroupItem } from '@/shared/types';

/**
 * A tool call reads as one compact line: its name and how long it took. What it
 * was called with stays folded away until the row is clicked.
 */
test('toolRowCollapsedByDefault: the row shows name and duration, the detail only after a click', () => {
  render(
    <ToolRenderer
      toolName="LookupThing"
      toolInput={{ query: 'needle-in-haystack', limit: 3 }}
      toolResult={{ content: 'ok', isError: false, timestamp: '2026-12-14T10:00:02.400Z' }}
      startedAt="2026-12-14T10:00:00.000Z"
      mode="input"
    />,
  );

  const trigger = screen.getByRole('button', { name: /LookupThing/ });
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.ok(screen.getByText('2.4s'), 'the row shows how long the call took');

  const detail = screen.getByText(/"limit": 3/);
  assert.equal(detail.closest('[data-state]')?.getAttribute('data-state'), 'closed');

  fireEvent.click(trigger);

  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(detail.closest('[data-state]')?.getAttribute('data-state'), 'open');
});

test('a call that is still running shows no duration', () => {
  render(
    <ToolRenderer
      toolName="LookupThing"
      toolInput={{ query: 'needle' }}
      toolResult={null}
      startedAt="2026-12-14T10:00:00.000Z"
      mode="input"
    />,
  );

  assert.equal(screen.queryByText(/^\d+(\.\d)?s$/), null);
});

test('a command line shows only once its row, or its group, is open', () => {
  const call = (id: string, command: string) => ({
    type: 'assistant', isToolUse: true, toolName: 'Bash', toolId: id, toolInput: { command }, content: '',
    timestamp: '2026-12-14T10:00:00.000Z', toolResult: { content: 'fatto', isError: false },
  });
  const row = render(<ToolRenderer toolName="Bash" toolInput={{ command: 'git status', description: 'Show status' }} toolResult={null} mode="input" hideCommand />);
  assert.equal(screen.queryByText('git status'), null);
  assert.equal(screen.queryByText('Show status'), null);
  fireEvent.click(screen.getByRole('button', { name: /^Bash/ }));
  assert.ok(screen.getByText('git status'));
  row.unmount();

  const group = {
    isGroup: true, toolName: 'Bash', timestamp: '2026-12-14T10:00:00.000Z', preview: 'git log',
    messages: [call('a', 'git status'), call('b', 'git log')],
  } as unknown as ToolGroupItem;
  render(<ToolGroupContainer group={group} prevMessage={null} createDiff={() => []} getMessageKey={(message) => String(message.toolId)} provider="claude" />);
  assert.equal(screen.queryByText('git log'), null);
  fireEvent.click(screen.getByRole('button', { name: /Bash/ }));
  assert.ok(screen.getByText('git status'));
  assert.ok(screen.getByText('git log'));
});
