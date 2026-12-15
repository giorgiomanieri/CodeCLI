import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import CodeModeComparison from '@/modules/claude-mods/CodeModeComparison';

const side = (outputTokens: number) => ({
  inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null, durationMs: 61_000, steps: 1,
  models: ['m'], answer: null, files: [{ path: 'a.txt', added: 1, removed: 0 }], deniedCalls: 0, error: null,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('a task is sent for the open project and its two sides are compared', async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify({
    data: { comparison: init?.method === 'POST'
      ? { status: 'done', startedAt: '', task: 'do it', error: null, sides: [side(200), side(150)] }
      : null },
  }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  render(<CodeModeComparison project={{ projectId: 'p', displayName: 'Project' }} />);

  const start = screen.getByRole('button') as HTMLButtonElement;
  expect(start.disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'do it' } });
  fireEvent.click(start);

  expect((await screen.findAllByText('-25%')).length).toBe(2);
  expect(screen.getAllByText('a.txt').length).toBe(2);
  expect(screen.getAllByText('1 min 1 s').length).toBe(2);
  const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ projectId: 'p', task: 'do it', model: '' });
});
