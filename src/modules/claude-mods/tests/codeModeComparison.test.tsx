import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import '@/modules/i18n';
import CodeModeComparison from '@/modules/claude-mods/CodeModeComparison';

const side = (outputTokens: number, costUsd: number | null = null) => ({
  inputTokens: 0, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd, durationMs: 61_000, steps: 1,
  models: ['m'], answer: null, files: [{ path: 'a.txt', added: 1, removed: 0 }], deniedCalls: 0, error: null,
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test('a task is sent for the open project and its two sides are compared', async () => {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify({
    data: { comparison: init?.method === 'POST'
      ? { status: 'done', startedAt: '', task: 'do it', error: null, sides: [side(2000), side(1500)] }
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

test.each([
  ['cheaper', [side(2000, 0.5), side(1500, 0.25)], '50% (in meno|less)'],
  ['even', [side(2000, 0.5), side(1500, 0.45)], 'Alla pari|Even'],
  ['blocked', [side(2000, 0.5), { ...side(1500, 0.1), deniedCalls: 1 }], 'non valida|Not a valid'],
  ['different work', [side(2000, 0.5), { ...side(1500, 0.1), files: [] }], 'non valida|Not a valid'],
])('the verdict says when the runs are %s', async (_name, sides, text) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    data: { comparison: { status: 'done', startedAt: '', task: 'do it', error: null, copy: { files: 0, leftOut: 2, leftOutBytes: 7.8e9 }, sides } },
  }), { status: 200 })));
  render(<CodeModeComparison project={{ projectId: 'p', displayName: 'Project' }} />);
  expect((await screen.findByRole('status')).textContent).toMatch(new RegExp(text));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByText(/7[.,]8 GB/)).toBeTruthy();
});
