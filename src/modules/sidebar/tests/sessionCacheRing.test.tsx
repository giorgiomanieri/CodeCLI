import assert from 'node:assert/strict';

import { act, cleanup, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { Project, SessionWithProvider, SidebarProjectListProps } from '@/shared/types';
import { publishSessionCache } from '@/shared/sessionCache';

vi.mock('@/shared/hooks/useProviderCapabilities', () => ({
  useSessionForkingProviders: () => new Set(),
}));

vi.mock('@/modules/sidebar/SessionOptions', () => ({ default: () => null }));

const { default: SidebarSessionItem } = await import('@/modules/sidebar/SidebarSessionItem');

const t = ((key: string) => key) as unknown as SidebarProjectListProps['t'];
const noop = () => {};
const PROJECT = { projectId: 'project-1', name: 'project-1', displayName: 'project one', fullPath: '/tmp/project-1', sessions: [] } as unknown as Project;

const renderRow = (activity?: { activity: 'thinking' | 'idle'; since: number }, extra: Record<string, unknown> = {}) => render(
  React.createElement(SidebarSessionItem, {
    project: PROJECT,
    session: { id: 's1', summary: 'session one', lastActivity: '2026-08-21T09:59:00.000Z', __provider: 'claude', ...extra } as unknown as SessionWithProvider,
    selectedSession: null,
    isProcessing: false,
    hasBackgroundWork: false,
    needsAttention: false,
    currentTime: new Date('2026-08-21T10:00:00.000Z'),
    isEditing: false,
    renameDraft: '',
    onRenameDraftChange: noop,
    onStartEditingSession: noop,
    onCancelEditingSession: noop,
    onSaveEditingSession: noop,
    onProjectSelect: noop,
    onSessionSelect: noop,
    onArchiveSession: noop,
    onDeleteSession: noop,
    isSelecting: false,
    isChecked: false,
    onToggleSessionSelected: noop,
    activity,
    t,
  } as never),
);

beforeEach(async () => {
  await i18n.changeLanguage('it');
});

afterEach(() => {
  cleanup();
  publishSessionCache('s1', null);
  vi.useRealTimers();
});

test('a row shows the ring while the cache is valid and hides it once it has expired', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));
  act(() => publishSessionCache('s1', { lastRequestAt: '2026-12-14T09:57:00.000Z', ttlMs: 300_000, working: false }));
  const { container } = renderRow();
  assert.ok(container.querySelector('[data-session-cache] [data-cache-timer]'));

  act(() => { vi.advanceTimersByTime(121_000); });
  assert.equal(container.querySelector('[data-cache-timer]'), null);
});

test('a session with no published cache shows no ring, and an already expired one neither', () => {
  assert.equal(renderRow().container.querySelector('[data-cache-timer]'), null);
  cleanup();
  act(() => publishSessionCache('s1', { lastRequestAt: '2020-01-01T00:00:00.000Z', ttlMs: 300_000, working: false }));
  assert.equal(renderRow().container.querySelector('[data-cache-timer]'), null);
});

test('a row that is not open shows the ring from the session list, and hides it when it has expired', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));
  const { container } = renderRow(undefined, { cache: { lastRequestAt: '2026-12-14T09:58:00.000Z', ttlMs: 300_000 } });
  assert.ok(container.querySelector('[data-session-cache] [data-cache-timer]'));
  cleanup();
  assert.equal(renderRow(undefined, { cache: { lastRequestAt: '2026-12-14T09:50:00.000Z', ttlMs: 300_000 } }).container.querySelector('[data-cache-timer]'), null);
  cleanup();
  assert.equal(renderRow(undefined, { cache: null }).container.querySelector('[data-cache-timer]'), null);
});

test('the live value of the open session wins over the list', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'));
  act(() => publishSessionCache('s1', { lastRequestAt: '2026-12-14T09:59:00.000Z', ttlMs: 300_000, working: false }));
  const { container } = renderRow(undefined, { cache: { lastRequestAt: '2026-12-14T09:00:00.000Z', ttlMs: 300_000 } });
  assert.equal(container.querySelector('[data-cache-timer]')?.getAttribute('data-cache-fraction'), '0.800');
});

test('while the agent works the row ring stays full', () => {
  act(() => publishSessionCache('s1', { lastRequestAt: new Date(Date.now() - 280_000).toISOString(), ttlMs: 300_000, working: false }));
  const { container } = renderRow({ activity: 'thinking', since: Date.now() });
  assert.equal(container.querySelector('[data-cache-timer]')?.getAttribute('data-cache-fraction'), '1.000');
});
