import assert from 'node:assert/strict';

import { render } from '@testing-library/react';
import React from 'react';
import { test, vi } from 'vitest';

import type { Project, SessionWithProvider, SidebarProjectListProps } from '@/shared/types';

vi.mock('@/shared/hooks/useProviderCapabilities', () => ({
  useSessionForkingProviders: () => new Set(),
}));

const shown = vi.hoisted(() => ({ details: '' }));
vi.mock('@/modules/sidebar/SessionOptions', () => ({
  default: ({ details }: { details: string }) => { shown.details = details; return null; },
}));

const { default: SidebarSessionItem } = await import('@/modules/sidebar/SidebarSessionItem');

const t = ((key: string) => key) as unknown as SidebarProjectListProps['t'];
const noop = () => {};
const PROJECT = { projectId: 'project-1', name: 'project-1', displayName: 'project one', fullPath: '/tmp/project-1', sessions: [] } as unknown as Project;

const renderRow = (session: Record<string, unknown>) => render(
  React.createElement(SidebarSessionItem, {
    project: PROJECT,
    session: { id: 's1', summary: 'session one', lastActivity: '2026-08-21T09:59:00.000Z', __provider: 'claude', ...session } as unknown as SessionWithProvider,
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
    t,
  }),
);

test('the model of a session is told by its menu, not by every row', () => {
  const { container } = renderRow({ launchedBySessionId: 'parent', model: 'claude-sonnet-5-5', messageCount: 3 });
  assert.equal(shown.details, 'sessionOptions.providerSession · claude-sonnet-5-5 · sessions.messageCount');
  assert.ok(!container.textContent?.includes('sonnet'));
});

test('a session whose model is not known names only its provider', () => {
  renderRow({ model: null });
  assert.equal(shown.details, 'sessionOptions.providerSession');
});
