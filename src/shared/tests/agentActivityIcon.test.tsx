import assert from 'node:assert/strict';

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import AgentActivityIcon from '@/shared/components/AgentActivityIcon';

/**
 * The agent's state as an icon: Italian labels per state, nothing when idle,
 * the tool's name and seconds, and no animation with reduced motion.
 */

const stubReducedMotion = (reduce: boolean) => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
};

beforeEach(async () => {
  await i18n.changeLanguage('it');
  stubReducedMotion(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const animatedClasses = (container: HTMLElement) =>
  [...container.querySelectorAll('*')]
    .map((element) => element.getAttribute('class') ?? '')
    .filter((value) => /animate-|agent-activity-/.test(value));

test('each state has its Italian label as aria-label and title', () => {
  const cases: Array<[Parameters<typeof AgentActivityIcon>[0], string]> = [
    [{ activity: 'thinking' }, 'Sta ragionando'],
    [{ activity: 'writing' }, 'Sta scrivendo'],
    [{ activity: 'tool', toolName: 'Bash' }, 'Usa Bash'],
    [{ activity: 'waiting' }, 'In attesa di una tua risposta'],
  ];
  for (const [props, label] of cases) {
    const { unmount } = render(<AgentActivityIcon {...props} />);
    const icon = screen.getByRole('img', { name: label });
    assert.equal(icon.getAttribute('title'), label);
    unmount();
  }
});

test('idle shows nothing', () => {
  const { container } = render(<AgentActivityIcon activity="idle" />);
  assert.equal(container.innerHTML, '');
});

test('thinking pulses three dots, the waiting bell uses the accent colour', () => {
  const thinking = render(<AgentActivityIcon activity="thinking" />);
  assert.equal(thinking.container.querySelectorAll('.animate-pulse').length, 3);
  thinking.unmount();
  const waiting = render(<AgentActivityIcon activity="waiting" />);
  assert.ok(waiting.container.firstElementChild?.className.includes('text-primary'));
  assert.equal(animatedClasses(waiting.container).length, 1);
});

test('a tool shows its name and the seconds since it started', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const { container } = render(<AgentActivityIcon activity="tool" toolName="Bash" since={7_000} />);
  assert.ok(container.textContent?.includes('Bash · 3 s'));
  act(() => { vi.advanceTimersByTime(2000); });
  assert.ok(container.textContent?.includes('Bash · 5 s'));
});

test('reducedMotionHasNoAnimationClass', () => {
  stubReducedMotion(true);
  for (const activity of ['thinking', 'writing', 'tool', 'waiting'] as const) {
    const { container, unmount } = render(<AgentActivityIcon activity={activity} toolName="Bash" />);
    assert.deepEqual(animatedClasses(container), [], activity);
    assert.ok(container.querySelector('svg, [aria-label]'), `${activity} still shows its icon`);
    unmount();
  }
});

test('showLabel writes the state beside the icon, for phones; without it the icon stands alone', () => {
  const texts = { thinking: 'Sta ragionando', writing: 'Sta scrivendo', waiting: 'In attesa di una tua risposta' } as const;
  for (const [activity, text] of Object.entries(texts)) {
    const { container, unmount } = render(<AgentActivityIcon activity={activity as keyof typeof texts} showLabel />);
    assert.equal(container.textContent, text, activity);
    unmount();
    const alone = render(<AgentActivityIcon activity={activity as keyof typeof texts} />);
    assert.equal(alone.container.textContent, '', activity);
    alone.unmount();
  }
  const tool = render(<AgentActivityIcon activity="tool" toolName="Bash" since={Date.now()} showLabel />);
  assert.ok(tool.container.textContent?.startsWith('Bash · 0 s'));
});

test('a server timestamp ahead of this clock counts from now, never negative', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const { container } = render(<AgentActivityIcon activity="tool" toolName="Bash" since={60_000} />);
  assert.ok(container.textContent?.includes('Bash · 0 s'));
  act(() => { vi.advanceTimersByTime(2000); });
  assert.ok(container.textContent?.includes('Bash · 2 s'));
});

test('size sm is smaller than md', () => {
  const sm = render(<AgentActivityIcon activity="waiting" size="sm" />);
  assert.ok(sm.container.querySelector('svg')?.getAttribute('class')?.includes('h-3.5'));
  sm.unmount();
  const md = render(<AgentActivityIcon activity="waiting" size="md" />);
  assert.ok(md.container.querySelector('svg')?.getAttribute('class')?.includes('h-4'));
});
