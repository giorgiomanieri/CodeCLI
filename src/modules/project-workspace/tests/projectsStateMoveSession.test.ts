import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import type { Project, ServerEvent } from '@/shared/types';
import { useProjectsState } from '@/modules/project-workspace/hooks/useProjectsState';

const projectsResponse = vi.hoisted(() => vi.fn());
vi.mock('@/shared/api', () => ({
  api: {
    projects: () => projectsResponse(),
    projectTaskmaster: () => Promise.resolve({ ok: false }),
    sessionDetails: () => Promise.resolve({ ok: false }),
    projectSessions: () => Promise.resolve({ ok: false }),
  },
}));

const project = (projectId: string, ...ids: string[]) => ({
  projectId, path: `/${projectId}`, fullPath: `/${projectId}`, displayName: projectId, isStarred: false,
  sessions: ids.map((id) => ({ id, summary: id, __provider: 'claude' })), sessionMeta: { hasMore: false, total: ids.length },
}) as unknown as Project;

test('a moved session changes project in the list, and the open one takes the workspace with it', async () => {
  const answer = (...projects: Project[]) => projectsResponse.mockResolvedValue({ ok: true, json: async () => projects });
  answer(project('uno', 's1', 's2'), project('due', 's3'));
  let send: (event: ServerEvent) => void = () => {};
  const subscribe = (handler: typeof send) => { send = handler; return () => {}; };
  const navigate = vi.fn();
  const isSessionProcessing = () => false;
  const { result } = renderHook(() => useProjectsState({ sessionId: 's1', navigate, subscribe, isMobile: false, isSessionProcessing }));
  await waitFor(() => expect(result.current.selectedProject?.projectId).toBe('uno'));

  answer(project('uno', 's2'), project('due', 's3', 's1'));
  await act(async () => { send({ kind: 'projects_changed' }); });

  expect(result.current.projects.map((item) => item.sessions?.map((session) => session.id).sort())).toEqual([['s2'], ['s1', 's3']]);
  expect(result.current.projects.map((item) => item.sessionMeta?.total)).toEqual([1, 2]);
  expect(result.current.selectedProject?.projectId).toBe('due');
  expect(result.current.selectedSession?.id).toBe('s1');
});
