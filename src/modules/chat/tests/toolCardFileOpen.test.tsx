import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { test, vi } from 'vitest';

import { ToolRenderer } from '@/modules/chat/tools/ToolRenderer';

/** A file path on a tool card is a control: clicking it hands the path to the chat's onFileOpen. */
test('clicking the file path on a Read tool card calls onFileOpen with the path', () => {
  const onFileOpen = vi.fn();
  render(
    <ToolRenderer
      toolName="Read"
      toolInput={{ file_path: '/repo/src/a.ts' }}
      mode="input"
      onFileOpen={onFileOpen}
    />,
  );

  fireEvent.click(screen.getByTitle('/repo/src/a.ts'));

  assert.deepEqual(onFileOpen.mock.calls, [['/repo/src/a.ts']]);
});
