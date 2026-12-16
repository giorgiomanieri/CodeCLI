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
    isGroup: true, toolName: 'Bash', timestamp: '2026-12-14T10:00:00.000Z',
    messages: [call('a', 'git status'), call('b', 'git log')],
  } as unknown as ToolGroupItem;
  render(<ToolGroupContainer group={group} prevMessage={null} createDiff={() => []} getMessageKey={(message) => String(message.toolId)} provider="claude" />);
  assert.equal(screen.queryByText('git log'), null);
  fireEvent.click(screen.getByRole('button', { name: /Bash/ }));
  assert.ok(screen.getByText('git status'));
  assert.ok(screen.getByText('git log'));
});

test('a group names its latest tool and the number of calls, nothing of what they worked on', () => {
  const call = (id: string, toolName: string, toolInput: Record<string, unknown>) => ({
    type: 'assistant', isToolUse: true, toolName, toolId: id, toolInput: JSON.stringify(toolInput), content: '',
    timestamp: '2026-12-14T10:00:00.000Z', toolResult: { content: 'fatto', isError: false },
  });
  const group = {
    _isGroup: true, toolName: 'Read', timestamp: '2026-12-14T10:00:00.000Z',
    messages: [call('a', 'Edit', { file_path: '/p/a.ts', old_string: 'uno', new_string: 'due' }), call('b', 'Read', { file_path: '/p/b.ts' })],
  } as unknown as ToolGroupItem;
  render(<ToolGroupContainer group={group} prevMessage={null} createDiff={() => [{ type: 'added', content: 'due', lineNum: 1 }]} getMessageKey={(message) => String(message.toolId)} provider="claude" />);
  assert.equal(screen.getByRole('button', { name: /Read/ }).textContent, 'Readx2');
});

test('a lone call shows its name only, and its file once opened', () => {
  const message = {
    type: 'assistant', isToolUse: true, toolName: 'Read', toolId: 'a', toolInput: JSON.stringify({ file_path: '/p/b.ts' }), content: '',
    timestamp: '2026-12-14T10:00:00.000Z', toolResult: { content: 'fatto', isError: false },
  };
  const group = { _isGroup: true, toolName: 'Read', timestamp: message.timestamp, messages: [message] } as unknown as ToolGroupItem;
  const { container } = render(<ToolGroupContainer group={group} prevMessage={null} createDiff={() => []} getMessageKey={(item) => String(item.toolId)} provider="claude" />);
  assert.equal(container.textContent, 'Read');
  fireEvent.click(screen.getByRole('button', { name: 'Read' }));
  assert.ok(screen.getByText('b.ts'));
});

test('a closed command row keeps its duration and number of lines for when it is open', () => {
  const { container } = render(
    <ToolRenderer toolName="Bash" toolInput={{ command: 'git status' }} toolResult={{ content: 'uno\ndue', isError: false, timestamp: '2026-12-14T10:00:02.400Z' }} startedAt="2026-12-14T10:00:00.000Z" mode="input" hideCommand />,
  );
  assert.equal(container.textContent, 'Bash');
  fireEvent.click(screen.getByRole('button', { name: /^Bash/ }));
  assert.ok(screen.getByText('2.4s'));
});
