import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { useUncoveredTerminalDialog } from '@/modules/chat/hooks/useTerminalDialog';
import type { TuiDialog } from '@/shared/types';

const dialog = (id: string, ...labels: string[]): TuiDialog => ({ id, body: [], options: labels.map((label) => ({ label, selected: false })) });
const QUESTION = dialog('q', 'Vanno bene', 'Da correggere', 'Type something else');
const PERMISSION = dialog('p', 'Yes', 'No');

const show = (first: TuiDialog | null, state: { hasCard: boolean; hooksReport: boolean }) =>
  renderHook((props: { dialog: TuiDialog | null; hasCard: boolean; hooksReport: boolean }) =>
    useUncoveredTerminalDialog(props.dialog, props), { initialProps: { dialog: first, ...state } });
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('a question is not shown beside its card: not before it, nor while the terminal takes the answer', () => {
  const view = show(QUESTION, { hasCard: false, hooksReport: true });
  wait(4_000);
  expect(view.result.current).toBeNull();
  view.rerender({ dialog: QUESTION, hasCard: true, hooksReport: true });
  wait(10_000);
  expect(view.result.current).toBeNull();
  view.rerender({ dialog: QUESTION, hasCard: false, hooksReport: true });
  wait(4_000);
  expect(view.result.current).toBeNull();
  view.rerender({ dialog: null, hasCard: false, hooksReport: true });
  wait(10_000);
  expect(view.result.current).toBeNull();
});

test('a question still open in the terminal comes back when its card is gone, or never came', () => {
  const closed = show(QUESTION, { hasCard: true, hooksReport: true });
  closed.rerender({ dialog: QUESTION, hasCard: false, hooksReport: true });
  wait(5_000);
  expect(closed.result.current).toBe(QUESTION);

  const missing = show(QUESTION, { hasCard: false, hooksReport: true });
  wait(5_000);
  expect(missing.result.current).toBe(QUESTION);
});

test('another dialog waits for its card, and shows when none comes', () => {
  const view = show(PERMISSION, { hasCard: false, hooksReport: true });
  wait(1_000);
  expect(view.result.current).toBeNull();
  view.rerender({ dialog: PERMISSION, hasCard: true, hooksReport: true });
  wait(10_000);
  expect(view.result.current).toBeNull();

  view.rerender({ dialog: dialog('m', 'Opus', 'Sonnet'), hasCard: false, hooksReport: true });
  expect(view.result.current).toBeNull();
  wait(2_000);
  expect(view.result.current?.id).toBe('m');
});

test('without the hooks the terminal is the only place that asks, and it shows at once', () => {
  expect(show(QUESTION, { hasCard: false, hooksReport: false }).result.current).toBe(QUESTION);
});
