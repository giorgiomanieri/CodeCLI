import { beforeEach, expect, test, vi } from 'vitest';

import type { Project, SessionWithProvider } from '@/shared/types';
import { buildProjectSessionTree } from '@/modules/sidebar/utils/projectSessionTree';
import { takeNewSidebarOrder } from '@/modules/sidebar/utils/sidebarOrder';
import { getAllSessions, getProjectLastActivity, sortProjects } from '@/modules/sidebar/utils/sidebarProjectFormatting';

const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const project = (projectId: string, sessions: Record<string, unknown>[]) => ({ projectId, displayName: projectId, fullPath: projectId, sessions }) as unknown as Project;
const a = { id: 'a', lastActivity: '2026-01-03T10:00:00Z' };
const b = { id: 'b', lastActivity: '2026-01-02T10:00:00Z' };
const ids = (item: Project) => getAllSessions(item).map((session) => session.id);

beforeEach(() => takeNewSidebarOrder());

test('a session that works keeps its place until a new order is asked for', () => {
  expect(ids(project('p', [a, b]))).toEqual(['a', 'b']);
  const worked = project('p', [a, { ...b, lastActivity: soon(1) }]);
  expect(ids(worked)).toEqual(['a', 'b']);
  expect(getProjectLastActivity(worked)!.getTime()).toBeGreaterThan(Date.now());

  takeNewSidebarOrder();
  expect(ids(worked)).toEqual(['b', 'a']);
});

test('sessions of the same moment do not swap when the server lists them the other way round', () => {
  const twin = { ...b, lastActivity: a.lastActivity };
  expect(ids(project('p', [a, twin]))).toEqual(['a', 'b']);
  expect(ids(project('p', [{ ...twin, lastActivity: soon(1) }, a]))).toEqual(['a', 'b']);
});

test('a new session goes first and moves no other', () => {
  ids(project('p', [a, b]));
  expect(ids(project('p', [{ ...b, lastActivity: soon(1) }, { id: 'new', lastActivity: soon(2) }, a]))).toEqual(['new', 'a', 'b']);
});

test('projects sorted by date keep their place too', () => {
  const names = (items: Project[]) => sortProjects(items, 'date').map((item) => item.projectId);
  expect(names([project('second', [b]), project('first', [a])])).toEqual(['first', 'second']);
  const worked = [project('second', [{ ...b, lastActivity: soon(1) }]), project('first', [a])];
  expect(names(worked)).toEqual(['first', 'second']);
  takeNewSidebarOrder();
  expect(names(worked)).toEqual(['second', 'first']);
});

test('a session that starts another does not move', () => {
  const tree = (sessions: Record<string, unknown>[]) =>
    buildProjectSessionTree(getAllSessions(project('p', sessions)) as SessionWithProvider[], 'p').map((row) => row.session.id);
  expect(tree([a, b])).toEqual(['a', 'b']);
  const launched = { id: 'c', lastActivity: soon(1), launchedBySessionId: 'b' };
  expect(tree([launched, a, b])).toEqual(['a', 'b', 'c']);
});

test('the order survives a reload', async () => {
  ids(project('p', [a, b]));
  await Promise.resolve();
  vi.resetModules();
  const reloaded = await import('@/modules/sidebar/utils/sidebarProjectFormatting');
  expect(reloaded.getAllSessions(project('p', [a, { ...b, lastActivity: soon(1) }])).map((session) => session.id)).toEqual(['a', 'b']);
});
