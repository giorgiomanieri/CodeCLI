import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import SidebarSessionItem from '@/modules/sidebar/SidebarSessionItem';
import { getSessionTabs, reloadSessionTabs } from '@/shared/sessionTabs';
import type { Project, SessionActivityState, SessionWithProvider } from '@/shared/types';

vi.mock('@/modules/sidebar/hooks/useCompactSidebar', () => ({ useCompactSidebar: () => false }));
vi.mock('@/modules/sidebar/SessionOptions', () => ({ default: () => null }));

const project = { projectId: 'p', displayName: 'Negozio', fullPath: '/p', sessions: [] } as unknown as Project;
const session = { id: 'uno', summary: 'Regia', __provider: 'codex' } as unknown as SessionWithProvider;
const noop = () => {};

beforeEach(async () => {
  localStorage.clear();
  reloadSessionTabs();
  await i18n.changeLanguage('it');
});

const renderRow = (props: Partial<ComponentProps<typeof SidebarSessionItem>> = {}) => render(
  <SidebarSessionItem
    project={project} session={session} selectedSession={null} isProcessing={false} hasBackgroundWork={false}
    needsAttention={false} currentTime={new Date('2026-10-29T11:00:00Z')} isEditing={false} renameDraft=""
    onRenameDraftChange={noop} onStartEditingSession={noop} onCancelEditingSession={noop} onSaveEditingSession={noop}
    onProjectSelect={noop} onSessionSelect={noop} onArchiveSession={noop} onDeleteSession={noop}
    isSelecting={false} isChecked={false} onToggleSessionSelected={noop} t={i18n.getFixedT('it', 'sidebar')}
    {...props}
  />,
);
const isBlinking = () => screen.getByRole('link').className.includes('awaiting-answer');

test('the pin of a session row puts the session on the tabs and takes it off, without opening it', () => {
  const onSessionSelect = vi.fn();
  renderRow({ onSessionSelect });
  const button = screen.getByRole('button', { name: 'Fissa Regia nelle schede' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button);
  expect(getSessionTabs()).toMatchObject([{ id: 'uno', title: 'Regia', provider: 'codex', projectId: 'p', projectName: 'Negozio' }]);

  const pressed = screen.getByRole('button', { name: 'Togli Regia dalle schede' });
  expect(pressed.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(pressed);
  expect(getSessionTabs()).toEqual([]);
  expect(onSessionSelect).not.toHaveBeenCalled();
});

test('a pinned row has the dot of its tab: green when free, red for a question, orange at work', () => {
  const dot = () => screen.queryByRole('status')?.className ?? '';
  const first = renderRow();
  expect(dot()).toBe('');
  fireEvent.click(screen.getByRole('button', { name: 'Fissa Regia nelle schede' }));
  expect(dot()).toContain('bg-green-500');
  first.unmount();

  const asking = { ...session, asksUser: true };
  const second = renderRow({ session: asking });
  expect(dot()).toContain('bg-red-500');
  second.unmount();
  renderRow({ session: asking, hasBackgroundWork: true });
  expect(dot()).toContain('bg-orange-500');
});

test('a row blinks for an open question, and for one left in the last reply only when the session has a tab', () => {
  const view = renderRow({ activity: { activity: 'waiting' } as SessionActivityState });
  expect(isBlinking()).toBe(true);
  view.unmount();

  renderRow({ session: { ...session, asksUser: true } });
  expect(isBlinking()).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Fissa Regia nelle schede' }));
  expect(isBlinking()).toBe(true);
});
