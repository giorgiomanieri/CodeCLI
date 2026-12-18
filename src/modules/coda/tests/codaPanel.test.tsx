import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { CodaPanel } from '@/modules/coda';
import type { CodaSnapshot } from '@/shared/types';

const { codaRequest } = vi.hoisted(() => ({ codaRequest: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { codaRequest } }));

const snapshot = (over: Partial<CodaSnapshot> = {}): CodaSnapshot => ({
  projectPath: '/p',
  updatedAt: null,
  user: ['Scegliere le cornici'],
  later: { Regia: ['Biomi'] },
  sessions: [
    { sessionId: 's1', name: 'Clima', updatedAt: '18/12 00:39', error: null, archived: false, waiting: ['Ascoltare la pioggia'], tasks: [
      { id: 'c1', text: 'Neve', state: 'inCorso' },
      { id: 'c2', text: 'Vento', state: 'inCoda' },
      { id: 'c3', text: 'Ghiaccio', state: 'inPausa' },
    ] },
    { sessionId: 's2', name: 'Vista', updatedAt: null, error: null, archived: false, waiting: [], tasks: [] },
  ],
  ...over,
});

const renderPanel = (value: CodaSnapshot, onOpenSession = vi.fn()) =>
  render(<CodaPanel snapshot={value} hasError={false} onClose={vi.fn()} onOpenSession={onOpenSession} />);

beforeEach(() => {
  codaRequest.mockReset();
  codaRequest.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { via: 'terminal' } }) });
});
afterEach(() => {
  vi.useRealTimers();
});

test('shows waiting items first', () => {
  renderPanel(snapshot());
  const waiting = screen.getByTestId('coda-waiting');
  expect(waiting.textContent).toContain('Ascoltare la pioggia');
  expect(waiting.textContent).toContain('Scegliere le cornici');
  const all = screen.getByTestId('coda-panel').textContent ?? '';
  expect(all.indexOf('Ascoltare la pioggia')).toBeLessThan(all.indexOf('Clima'));
});

test('shows a session with in-progress, queued and paused tasks, and a free one', () => {
  renderPanel(snapshot());
  expect(screen.getByTestId('coda-task-s1-c1').textContent).toContain('▶');
  expect(screen.getByTestId('coda-task-s1-c2').textContent).toContain('1.');
  expect(screen.getByTestId('coda-task-s1-c3').textContent).toContain('⏸');
  expect(screen.getByText('coda.free')).toBeTruthy();
});

test('the name of a session opens it', () => {
  const open = vi.fn();
  renderPanel(snapshot(), open);
  fireEvent.click(screen.getByRole('button', { name: 'Clima' }));
  expect(open).toHaveBeenCalledWith('s1');
});

test('pause posts the request and shows sent', async () => {
  renderPanel(snapshot());
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'coda.pause' })[0]); });
  expect(codaRequest).toHaveBeenCalledWith('s1', 'c1', 'pause');
  expect(screen.getByTestId('coda-task-s1-c1').textContent).toContain('coda.sent');
});

test('resume is offered on a paused task', async () => {
  renderPanel(snapshot());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'coda.resume' })); });
  expect(codaRequest).toHaveBeenCalledWith('s1', 'c3', 'resume');
});

test('the sent state clears when the file changes the state', async () => {
  const { rerender } = renderPanel(snapshot());
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'coda.pause' })[0]); });
  const changed = snapshot();
  changed.sessions[0].tasks[0] = { id: 'c1', text: 'Neve', state: 'inPausa' };
  rerender(<CodaPanel snapshot={changed} hasError={false} onClose={vi.fn()} onOpenSession={vi.fn()} />);
  expect(screen.getByTestId('coda-task-s1-c1').textContent).not.toContain('coda.sent');
});

test('after two minutes without change it reverts with the notice', async () => {
  vi.useFakeTimers();
  renderPanel(snapshot());
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'coda.pause' })[0]); });
  expect(screen.getByTestId('coda-task-s1-c1').textContent).toContain('coda.sent');
  await act(async () => { vi.advanceTimersByTime(120_000); });
  const row = screen.getByTestId('coda-task-s1-c1').textContent ?? '';
  expect(row).not.toContain('coda.sent');
  expect(row).toContain('coda.noConfirm');
});

test('a refused request shows the server message', async () => {
  codaRequest.mockResolvedValue({ ok: false, json: async () => ({ success: false, error: { message: 'The session waits for an answer in its chat: answer it first.' } }) });
  renderPanel(snapshot());
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'coda.pause' })[0]); });
  expect(screen.getByTestId('coda-task-s1-c1').textContent).toContain('answer it first');
});

test('an archived session has no buttons', () => {
  const value = snapshot();
  value.sessions = [{ ...value.sessions[0], archived: true }];
  renderPanel(value);
  expect(screen.queryByRole('button', { name: 'coda.pause' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'coda.resume' })).toBeNull();
});

test('a broken session shows its error line', () => {
  const value = snapshot();
  value.sessions = [{ ...value.sessions[1], error: 'Unexpected end of JSON input' }];
  renderPanel(value);
  expect(screen.getByText(/Unexpected end of JSON input/)).toBeTruthy();
});

test('without session files it shows the empty state', () => {
  renderPanel(snapshot({ sessions: [], user: [], later: {} }));
  expect(screen.getByText('coda.empty')).toBeTruthy();
});

test('an old sent state does not come back when the task returns to its earlier state', async () => {
  const { rerender } = renderPanel(snapshot());
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'coda.pause' })[0]); });
  const paused = snapshot();
  paused.sessions[0].tasks[0] = { id: 'c1', text: 'Neve', state: 'inPausa' };
  rerender(<CodaPanel snapshot={paused} hasError={false} onClose={vi.fn()} onOpenSession={vi.fn()} />);
  rerender(<CodaPanel snapshot={snapshot()} hasError={false} onClose={vi.fn()} onOpenSession={vi.fn()} />);
  const row = screen.getByTestId('coda-task-s1-c1').textContent ?? '';
  expect(row).not.toContain('coda.sent');
  expect(row).not.toContain('coda.noConfirm');
});
