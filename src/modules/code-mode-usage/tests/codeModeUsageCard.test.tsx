import { render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

import { CodeModeUsageCard } from '@/modules/code-mode-usage';

const { codeModeUsage } = vi.hoisted(() => ({ codeModeUsage: vi.fn() }));
vi.mock('@/shared/api', () => ({ api: { codeModeUsage } }));

const counts = (cacheRead: number, cacheWrite: number, output: number, input: number) => ({ cacheRead, cacheWrite, output, input });
const answer = (data: unknown) => codeModeUsage.mockResolvedValue({ ok: true, json: async () => ({ success: true, data }) });

beforeEach(() => {
  codeModeUsage.mockReset();
});

test('shows both totals, the classic estimate of the Code Mode work and the difference', async () => {
  answer({ days: 30, codeMode: { sessions: 39, tokens: counts(1_250_000_000, 60_000_000, 19_000_000, 1_000_000), classicEstimate: 3_900_000_000 }, classic: { sessions: 96, tokens: counts(2_500_000_000, 80_000_000, 9_000_000, 1_000_000) } });
  render(<CodeModeUsageCard />);
  expect(await screen.findByText('-66%')).toBeTruthy();
  expect(screen.getByTestId('code-mode-total').textContent).toContain('1.3B');
  expect(screen.getByTestId('classic-total').textContent).toContain('2.6B');
  expect(screen.getByTestId('code-mode-estimate').textContent).toContain('3.9B');
  const [actual, estimate] = screen.getAllByTestId('usage-bar');
  expect(actual.style.width).toBe('34.1%');
  expect(estimate.style.width).toBe('100%');
  expect(screen.getByText('codeModeUsage.parts.extra')).toBeTruthy();
});

test('without Code Mode sessions there are numbers and no chart', async () => {
  answer({ days: 30, codeMode: { sessions: 0, tokens: counts(0, 0, 0, 0), classicEstimate: 0 }, classic: { sessions: 3, tokens: counts(900, 50, 40, 10) } });
  render(<CodeModeUsageCard />);
  expect(await screen.findByText('codeModeUsage.empty')).toBeTruthy();
  expect(screen.queryAllByTestId('usage-bar')).toHaveLength(0);
  expect(screen.getByTestId('classic-total').textContent).toContain('1K');
});

test('a failed request leaves one quiet line', async () => {
  codeModeUsage.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
  render(<CodeModeUsageCard />);
  expect(await screen.findByText('codeModeUsage.error')).toBeTruthy();
});
