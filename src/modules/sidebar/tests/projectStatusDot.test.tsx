import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import ProjectStatusDot from '@/modules/sidebar/ProjectStatusDot';
import type { Project } from '@/shared/types';

const { activity } = vi.hoisted(() => ({ activity: new Map<string, { activity: string }>() }));
vi.mock('@/shared/hooks/useSessionActivity', () => ({ useAllSessionActivity: () => activity }));

const project = { projectId: 'p', sessions: [{ id: 'a' }, { id: 'b' }] } as unknown as Project;
const status = (props: { active?: string[]; background?: string[]; attention?: string[]; selected?: string } = {}) => {
  cleanup();
  render(<ProjectStatusDot project={project} selectedSessionId={props.selected} activeSessions={new Set(props.active)}
    backgroundSessionIds={new Set(props.background)} attentionSessionIds={new Set(props.attention)} />);
  return screen.queryByRole('status')?.getAttribute('aria-label') ?? null;
};

beforeEach(async () => { await i18n.changeLanguage('it'); });
afterEach(() => { cleanup(); activity.clear(); });

test('a project shows the most pressing state of its sessions', () => {
  expect(status()).toBeNull();
  expect(status({ active: ['altra'] })).toBeNull();
  expect(status({ active: ['a'], background: ['a'] })).toBe('1 sessione con attività in background');
  expect(status({ active: ['a', 'b'], background: ['b'] })).toBe('1 sessione al lavoro');
  activity.set('b', { activity: 'tool' });
  expect(status({ active: ['a'] })).toBe('2 sessioni al lavoro');
  expect(status({ active: ['a'], attention: ['b'] })).toBe('1 sessione richiede attenzione');
  expect(status({ active: ['a'], attention: ['b'], selected: 'b' })).toBe('2 sessioni al lavoro');
  activity.set('b', { activity: 'waiting' });
  expect(status({ active: ['a'] })).toBe('1 sessione richiede attenzione');
});
