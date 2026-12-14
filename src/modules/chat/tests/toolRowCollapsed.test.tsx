import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { test } from 'vitest';

import { ToolRenderer } from '@/modules/chat/tools/ToolRenderer';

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
