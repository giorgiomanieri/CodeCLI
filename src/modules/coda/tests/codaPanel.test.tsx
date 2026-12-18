import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { CodaPanel } from '@/modules/coda';
import type { CodaSnapshot } from '@/shared/types';

const { codaRequest, codaHideWaiting } = vi.hoisted(() => ({ codaRequest: vi.fn(), codaHideWaiting: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { codaRequest, codaHideWaiting } }));
const { preferences } = vi.hoisted(() => ({ preferences: new Map<string, unknown>() }));
vi.mock('@/shared/userSettings', () => ({
  readUserPreference: (key: string, fallback: unknown) => (preferences.has(key) ? preferences.get(key) : fallback),
  writeUserPreference: (key: string, value: unknown) => { preferences.set(key, value); },
}));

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
  preferences.clear();
  codaRequest.mockReset();
  codaHideWaiting.mockReset();
  codaHideWaiting.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: { hidden: true } }) });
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

/** The panel inside a row of the given width, with its right edge at that width. */
const placePanel = (rowWidth: number, panelWidth: number) => {
  const panel = screen.getByTestId('coda-panel');
  panel.getBoundingClientRect = () => ({ right: rowWidth, left: rowWidth - panelWidth, width: panelWidth } as DOMRect);
  panel.parentElement!.getBoundingClientRect = () => ({ width: rowWidth } as DOMRect);
};

test('dragging the left edge resizes the panel and keeps the width', () => {
  renderPanel(snapshot());
  const panel = screen.getByTestId('coda-panel');
  expect(panel.style.width).toBe('320px');
  placePanel(1200, 320);
  fireEvent.pointerDown(screen.getByRole('separator'));
  act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 700 })); });
  expect(panel.style.width).toBe('500px');
  act(() => { window.dispatchEvent(new MouseEvent('pointerup')); });
  expect(preferences.get('codaPanelWidth')).toBe(500);
});

test('the panel never leaves the chat beside it less than 280px, nor gets narrower than 220px', () => {
  renderPanel(snapshot());
  const panel = screen.getByTestId('coda-panel');
  placePanel(1200, 320);
  fireEvent.pointerDown(screen.getByRole('separator'));
  act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10 })); });
  expect(panel.style.width).toBe('920px');
  act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 1190 })); });
  expect(panel.style.width).toBe('220px');
  act(() => { window.dispatchEvent(new MouseEvent('pointerup')); });
});

test('opens at the kept width, and the arrow keys move the edge', () => {
  preferences.set('codaPanelWidth', 400);
  renderPanel(snapshot());
  const panel = screen.getByTestId('coda-panel');
  expect(panel.style.width).toBe('400px');
  placePanel(1200, 400);
  fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowLeft' });
  expect(panel.style.width).toBe('424px');
  expect(preferences.get('codaPanelWidth')).toBe(424);
});

test('the ✕ beside a waiting item hides it, naming the file it comes from', async () => {
  renderPanel(snapshot());
  const removeButtons = screen.getAllByRole('button', { name: 'coda.remove' });
  expect(removeButtons).toHaveLength(2);
  await act(async () => { fireEvent.click(removeButtons[1]); });
  expect(codaHideWaiting).toHaveBeenCalledWith('/p', 'utente', 'Scegliere le cornici');
  expect(screen.getByTestId('coda-waiting').textContent).not.toContain('Scegliere le cornici');
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'coda.remove' })); });
  expect(codaHideWaiting).toHaveBeenLastCalledWith('/p', 's1', 'Ascoltare la pioggia');
  expect(screen.queryByTestId('coda-waiting')).toBeNull();
});

test('a waiting item that could not be hidden comes back with the reason', async () => {
  codaHideWaiting.mockResolvedValue({ ok: false, json: async () => ({ error: { message: 'Niente coda' } }) });
  renderPanel(snapshot());
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'coda.remove' })[0]); });
  expect(screen.getByTestId('coda-waiting').textContent).toContain('Ascoltare la pioggia');
  expect(screen.getByText('Niente coda')).toBeTruthy();
});
