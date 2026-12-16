import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, expect, test } from 'vitest';

import { readUserPreference, resetUserPreferences } from '@/shared/userSettings';
import type { Project } from '@/shared/types';
import SidebarHeader from '@/modules/sidebar/SidebarHeader';
import { filterProjects, getProjectLastActivity, sortProjects } from '@/modules/sidebar/utils/sidebarProjectFormatting';

const t = ((key: string) => key) as unknown as TFunction;
const project = (displayName: string, ...activity: string[]) => ({
  projectId: displayName, displayName, fullPath: `D:/${displayName}`,
  sessions: activity.map((lastActivity, index) => ({ id: `${displayName}-${index}`, lastActivity })),
}) as unknown as Project;

afterEach(() => { cleanup(); resetUserPreferences(); });

test('the order is chosen in the menu above the list, which always offers both', () => {
  const noop = () => {};
  render(<SidebarHeader
    isPWA={false} isMobile={false} runningSessionsCount={0} searchFilter="" onSearchFilterChange={noop} onClearSearchFilter={noop}
    searchInMessages={false} onSearchInMessagesChange={noop} searchMode="projects" onSearchModeChange={noop} onRefresh={noop}
    isRefreshing={false} onNewSession={noop} onCreateProject={noop} onCollapseSidebar={noop} onShowSettings={noop} t={t}
  />);
  fireEvent.click(screen.getByRole('button', { name: 'header.more' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'header.sortByDate' }));
  expect(readUserPreference('projectSortOrder', 'name')).toBe('date');
  fireEvent.click(screen.getByRole('button', { name: 'header.more' }));
  expect(screen.getByRole('menuitem', { name: 'header.sortByName' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: 'header.sortByDate' })).toBeTruthy();
});

test('a search keeps whole the projects it names and only the matching sessions of the others', () => {
  const named = project('Atlas', '2026-01-01T10:00:00Z');
  const other = { ...project('Boreale'), sessions: [{ id: 'b1', summary: 'Login su Atlas' }, { id: 'b2', summary: 'Prezzi' }] } as unknown as Project;
  const none = project('Casa');
  const further = { sessionId: 'b9', provider: 'claude', projectId: 'Boreale', projectDisplayName: 'Boreale', sessionTitle: 'Atlas vecchio', lastActivity: null };
  const found = filterProjects([named, other, none], 'atlas', [further, { ...further, sessionId: 'b1' }]);
  expect(found[0]).toBe(named);
  expect(found.map((item) => item.displayName)).toEqual(['Atlas', 'Boreale']);
  expect(found[1].sessions?.map((session) => session.id)).toEqual(['b1', 'b9']);
});

test('a project is dated by its latest session, and one without sessions has no date and comes last', () => {
  const old = project('a', '2026-01-01T10:00:00Z');
  const recent = project('b', '2026-01-02T10:00:00Z', '2026-03-01T10:00:00Z');
  const empty = project('c');
  expect(getProjectLastActivity(recent)?.toISOString()).toBe('2026-03-01T10:00:00.000Z');
  expect(getProjectLastActivity(empty)).toBeNull();
  expect(sortProjects([empty, old, recent], 'date').map((item) => item.displayName)).toEqual(['b', 'a', 'c']);
});
