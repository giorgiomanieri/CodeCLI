import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import ChromeTaskNotice from '@/modules/chat/composer/ChromeTaskNotice';

const server = vi.hoisted(() => ({
  tasks: [] as Array<{ id: string; sessionId: string; startedAt: number }>,
  stop: vi.fn(),
  listener: null as ((event: { kind: string }) => void) | null,
}));
const answer = () => new Response(JSON.stringify({ success: true, data: { enabled: true, tasks: server.tasks } }));
vi.mock('@/shared/api', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  api: { chromeTasks: { list: async () => answer(), stop: server.stop } },
}));
const subscribe = (listener: (event: { kind: string }) => void) => {
  server.listener = listener;
  return () => { server.listener = null; };
};
vi.mock('@/shared/context/WebSocketContext', () => ({ useWebSocket: () => ({ subscribe }) }));

const settle = () => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

beforeEach(async () => {
  await i18n.changeLanguage('it');
  server.tasks = [];
  server.stop.mockReset();
});
afterEach(cleanup);

test('it shows when a task of this session starts, and Stop ends it', async () => {
  server.stop.mockImplementation(async () => { server.tasks = []; return answer(); });
  render(<ChromeTaskNotice sessionId="s1" />);
  await settle();
  expect(screen.queryByRole('status') === null).toBe(true);

  server.tasks = [{ id: 't1', sessionId: 's1', startedAt: 1 }];
  act(() => server.listener?.({ kind: 'chrome_tasks_changed' }));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Ferma' }));
  await settle();
  expect(server.stop.mock.calls).toEqual([['t1']]);
  expect(screen.queryByRole('status') === null).toBe(true);
});

test('the task of another session does not show', async () => {
  server.tasks = [{ id: 't1', sessionId: 's2', startedAt: 1 }];
  render(<ChromeTaskNotice sessionId="s1" />);
  await settle();
  expect(screen.queryByRole('status') === null).toBe(true);
});

test('a Stop that fails says so and can be tried again', async () => {
  server.tasks = [{ id: 't1', sessionId: 's1', startedAt: 1 }];
  server.stop.mockImplementation(async () => new Response(JSON.stringify({ error: { message: 'no' } }), { status: 500 }));
  render(<ChromeTaskNotice sessionId="s1" />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Ferma' }));
  await settle();
  expect(screen.getByRole('status').textContent).toContain('Impossibile fermare');
  expect((screen.getByRole('button', { name: 'Ferma' }) as HTMLButtonElement).disabled).toBe(false);
});
