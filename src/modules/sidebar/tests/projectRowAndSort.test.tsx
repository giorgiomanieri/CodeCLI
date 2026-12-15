import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, expect, test } from 'vitest';

import { readUserPreference, resetUserPreferences } from '@/shared/userSettings';
import type { Project } from '@/shared/types';
import ProjectSortSelect from '@/modules/sidebar/ProjectSortSelect';
import { getProjectLastActivity, sortProjects } from '@/modules/sidebar/utils/sidebarProjectFormatting';

const t = ((key: string) => key) as unknown as TFunction;
const project = (displayName: string, ...activity: string[]) => ({
  projectId: displayName, displayName, fullPath: `D:/${displayName}`,
  sessions: activity.map((lastActivity, index) => ({ id: `${displayName}-${index}`, lastActivity })),
}) as unknown as Project;

afterEach(() => { cleanup(); resetUserPreferences(); });

test('the order chosen above the list is saved', () => {
  render(<ProjectSortSelect t={t} />);
  const select = screen.getByRole('combobox') as HTMLSelectElement;
  expect(select.value).toBe('name');
  fireEvent.change(select, { target: { value: 'date' } });
  expect(select.value).toBe('date');
  expect(readUserPreference('projectSortOrder', 'name')).toBe('date');
});

test('a project is dated by its latest session, and one without sessions has no date and comes last', () => {
  const old = project('a', '2026-01-01T10:00:00Z');
  const recent = project('b', '2026-01-02T10:00:00Z', '2026-03-01T10:00:00Z');
  const empty = project('c');
  expect(getProjectLastActivity(recent)?.toISOString()).toBe('2026-03-01T10:00:00.000Z');
  expect(getProjectLastActivity(empty)).toBeNull();
  expect(sortProjects([empty, old, recent], 'date').map((item) => item.displayName)).toEqual(['b', 'a', 'c']);
});
