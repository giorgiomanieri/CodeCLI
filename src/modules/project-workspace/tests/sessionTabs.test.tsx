import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import SessionTabs from '@/modules/project-workspace/SessionTabs';
import { pinSessionTab, reloadSessionTabs, toSessionTab, unpinSessionTab } from '@/shared/sessionTabs';
import type { Project, ProjectSession } from '@/shared/types';

const state = vi.hoisted(() => ({
  selected: null as string | null,
  models: {} as Record<string, string>,
  busy: new Set<string>(),
  activity: new Map<string, { activity: string }>(),
  onSessionSelect: vi.fn(),
  onProjectSelect: vi.fn(),
}));
const project = {
  projectId: 'p', displayName: 'Negozio', fullPath: '/p',
  sessions: ['uno', 'due', 'tre'].map((id) => ({ id, summary: id, __provider: 'claude', asksUser: false })),
};
const projects = [project];
const attentionSessionIds = new Set<string>();
vi.mock('@/modules/project-workspace/context/ProjectsStateContext', () => ({
  useProjectMainState: () => ({
    selectedProject: project, selectedSession: project.sessions.find((session) => session.id === state.selected) ?? null,
    activeTab: 'chat', renameSession: async () => true,
  }),
  useProjectSidebarState: () => ({
    sidebarSharedProps: { projects, attentionSessionIds, onSessionSelect: state.onSessionSelect, onProjectSelect: state.onProjectSelect },
  }),
}));
vi.mock('@/shared/context/SessionProtectionContext', () => ({
  useBusySessionIdSet: () => state.busy, useBackgroundSessionIdSet: () => new Set(),
}));
vi.mock('@/modules/chat', () => ({ useSessionModel: (id: string | null) => (id && state.models[id]) || null }));
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => state.activity }));
vi.mock('@/modules/project-workspace/WorkspaceTitle', () => ({ default: () => <span>titolo</span> }));

const ids = () => screen.queryAllByRole('tab').map((tab) => tab.getAttribute('data-session-tab'));
const tab = (id: string) => screen.getAllByRole('tab').find((item) => item.getAttribute('data-session-tab') === id) as HTMLElement;
const pin = (...wanted: string[]) => wanted.forEach((id) => pinSessionTab(
  toSessionTab(project.sessions.find((session) => session.id === id) as unknown as ProjectSession, project as unknown as Project),
));
const close = (id: string) => fireEvent.click(screen.getByRole('button', { name: `Chiudi la scheda di ${id}` }));

beforeEach(async () => {
  localStorage.clear();
  reloadSessionTabs();
  Object.assign(state, { selected: null, models: {}, busy: new Set(), activity: new Map() });
  state.onSessionSelect.mockClear();
  state.onProjectSelect.mockClear();
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  await i18n.changeLanguage('it');
});
afterEach(cleanup);

test('only pinned sessions have a tab, and they are still there the next time the app opens', () => {
  state.busy = new Set(['tre']);
  state.activity = new Map([['tre', { activity: 'thinking' }]]);
  pin('uno', 'due');
  render(<SessionTabs />);
  expect(ids()).toEqual(['uno', 'due']);
  fireEvent.click(tab('due'));
  expect(state.onSessionSelect.mock.calls[0][0]).toMatchObject({ id: 'due', __projectId: 'p' });

  cleanup();
  reloadSessionTabs();
  render(<SessionTabs />);
  expect(ids()).toEqual(['uno', 'due']);
  act(() => unpinSessionTab('uno'));
  expect(ids()).toEqual(['due']);
});

test('the session on screen shows while it is open, and stays only if pinned', () => {
  pin('uno');
  state.selected = 'due';
  const view = render(<SessionTabs />);
  expect(ids()).toEqual(['uno', 'due']);
  state.selected = 'tre';
  view.rerender(<SessionTabs />);
  expect(ids()).toEqual(['uno', 'tre']);

  fireEvent.click(screen.getByRole('button', { name: 'Fissa tre nelle schede' }));
  state.selected = 'uno';
  view.rerender(<SessionTabs />);
  expect(ids()).toEqual(['uno', 'tre']);
});

test('a tab names the model of its session, also after another one is opened', () => {
  pin('uno');
  state.models = { uno: 'claude-opus-5-5' };
  state.selected = 'uno';
  const view = render(<SessionTabs />);
  expect(tab('uno').textContent).toContain('Opus 5.5');
  Object.assign(state, { selected: 'due', models: { due: 'claude-sonnet-5-5' } });
  view.rerender(<SessionTabs />);
  expect(tab('uno').textContent).toContain('Opus 5.5');
  expect(tab('due').textContent).toContain('Sonnet 5.5');
});

test('the dot of a tab is red for a question to answer, orange at work, green when free', () => {
  pin('uno', 'due', 'tre');
  const dot = (id: string) => tab(id).querySelector('[role="status"]');
  project.sessions[1]!.asksUser = true;
  state.busy = new Set(['uno', 'tre']);
  state.activity = new Map([['uno', { activity: 'waiting' }], ['tre', { activity: 'thinking' }]]);
  state.selected = 'due';
  const view = render(<SessionTabs />);
  expect(dot('uno')?.className).toContain('bg-red-500');
  expect(dot('due')?.className).toContain('bg-red-500');
  expect(dot('due')?.getAttribute('aria-label')).toBe('In attesa di una tua risposta');
  expect(dot('tre')?.className).toContain('bg-orange-500');
  // The whole tab blinks while it waits.
  const blinking = () => ids().filter((id) => tab(id!).className.includes('awaiting-answer'));
  expect(blinking()).toEqual(['uno', 'due']);

  // Answered: Claude is at work again, though its last words are still the question.
  state.activity = new Map([['due', { activity: 'thinking' }]]);
  view.rerender(<SessionTabs />);
  expect(dot('due')?.className).toContain('bg-orange-500');

  // Done, with nothing to ask.
  project.sessions[1]!.asksUser = false;
  Object.assign(state, { activity: new Map(), busy: new Set() });
  view.rerender(<SessionTabs />);
  expect(blinking()).toEqual([]);
  expect(dot('due')?.className).toContain('bg-green-500');
  expect(dot('due')?.getAttribute('aria-label')).toBe('Libera');
});

test('closing the tab on screen opens the next one, and the last one leaves the project', () => {
  pin('uno', 'due');
  state.selected = 'uno';
  const view = render(<SessionTabs />);
  close('uno');
  expect(state.onSessionSelect.mock.calls[0][0].id).toBe('due');
  state.selected = 'due';
  view.rerender(<SessionTabs />);
  close('due');
  expect(state.onProjectSelect).toHaveBeenCalledWith(project);
  state.selected = null;
  view.rerender(<SessionTabs />);
  expect(ids()).toEqual([]);
});

test('tabs move by dragging past the middle of another one, and with the keyboard', () => {
  pin('uno', 'due', 'tre');
  render(<SessionTabs />);
  const before = ids();
  const dataTransfer = { setData: () => {}, effectAllowed: '' };
  fireEvent.dragStart(tab(before[0]!), { dataTransfer });
  tab(before[2]!).getBoundingClientRect = () => ({ left: 100, width: 100 }) as DOMRect;
  const over = (clientX: number) => {
    const event = createEvent.dragOver(tab(before[2]!), { dataTransfer });
    Object.defineProperty(event, 'clientX', { value: clientX });
    fireEvent(tab(before[2]!), event);
  };
  over(120);
  expect(ids()).toEqual(before);
  over(180);
  expect(ids()).toEqual([before[1], before[2], before[0]]);
  fireEvent.dragEnd(tab(before[0]!), { dataTransfer });

  fireEvent.keyDown(tab(before[0]!), { key: 'ArrowLeft', ctrlKey: true, shiftKey: true });
  expect(ids()).toEqual([before[1], before[0], before[2]]);
});

test('arrows scroll the tabs only when they do not fit, and the one with nothing more to show is off', () => {
  const sizes = { scrollWidth: 400, clientWidth: 500, scrollLeft: 0 };
  const spies = (['scrollWidth', 'clientWidth'] as const).map((key) => vi.spyOn(Element.prototype, key, 'get').mockImplementation(() => sizes[key]));
  const scrollBy = vi.fn();
  Element.prototype.scrollBy = scrollBy;
  pin('uno', 'due', 'tre');
  const view = render(<SessionTabs />);
  expect(screen.queryByRole('button', { name: 'Scorri le schede a destra' }) === null).toBe(true);

  sizes.scrollWidth = 1200;
  view.rerender(<SessionTabs />);
  const arrow = (side: string) => screen.getByRole('button', { name: `Scorri le schede a ${side}` }) as HTMLButtonElement;
  expect([arrow('sinistra').disabled, arrow('destra').disabled]).toEqual([true, false]);
  fireEvent.click(arrow('destra'));
  expect(scrollBy.mock.calls[0][0].left).toBeGreaterThan(0);

  const strip = screen.getByRole('tablist');
  strip.scrollLeft = 700;
  fireEvent.scroll(strip);
  expect([arrow('sinistra').disabled, arrow('destra').disabled]).toEqual([false, true]);
  spies.forEach((spy) => spy.mockRestore());
});
