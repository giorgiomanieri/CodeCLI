import assert from 'node:assert/strict';

import { render } from '@testing-library/react';
import React from 'react';
import { beforeEach, test, vi } from 'vitest';

import type { Project, SessionWithProvider, SidebarProjectListProps } from '@/shared/types';

/**
 * One dot at the end of the row says a session's state, in the colours of its
 * tab: red when it waits for an answer, orange while it works, also only in the
 * background, green when it is free and on screen, pinned or with news to read.
 */

const recordedOptionsProps: Record<string, unknown>[] = [];

vi.mock('@/shared/hooks/useProviderCapabilities', () => ({
  useSessionForkingProviders: () => new Set(),
}));

vi.mock('@/modules/sidebar/SessionOptions', () => ({
  default: (props: Record<string, unknown>) => {
    recordedOptionsProps.push(props);
    return null;
  },
}));

const { default: SidebarSessionItem } = await import('@/modules/sidebar/SidebarSessionItem');

const t = ((key: string) => key) as unknown as SidebarProjectListProps['t'];
const NOW = new Date('2026-08-21T10:00:00.000Z');
const noop = () => {};

const PROJECT = { projectId: 'project-1', name: 'project-1', displayName: 'project one', fullPath: '/tmp/project-1', sessions: [] } as unknown as Project;
// Touched a minute ago, so the green "recently active" dot would apply.
const SESSION = { id: 's1', summary: 'session one', lastActivity: '2026-08-21T09:59:00.000Z', __provider: 'claude' } as unknown as SessionWithProvider;

const renderRow = (state: { isProcessing: boolean; hasBackgroundWork: boolean; needsAttention?: boolean }) => render(
  React.createElement(SidebarSessionItem, {
    project: PROJECT,
    session: SESSION,
    selectedSession: null,
    needsAttention: false,
    currentTime: NOW,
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
    ...state,
  }),
);

beforeEach(() => {
  recordedOptionsProps.length = 0;
});

test('background work shows as an orange dot, an idle session as none', () => {
  const idle = renderRow({ isProcessing: false, hasBackgroundWork: false });
  assert.equal(idle.container.querySelector('[role="status"]'), null);
  idle.unmount();

  const { container } = renderRow({ isProcessing: false, hasBackgroundWork: true });

  const dot = container.querySelector('[role="status"]');
  assert.ok(dot);
  assert.ok(dot.className.includes('bg-orange-500'));
  assert.equal(dot.getAttribute('aria-label'), 'tooltips.backgroundWorkIndicator');
  assert.equal(recordedOptionsProps.at(-1)?.isProcessing, false, 'the row is not locked the way a responding one is');
});

test('a response in flight shows an orange dot, also when there is news to read', () => {
  const { container } = renderRow({ isProcessing: true, hasBackgroundWork: false, needsAttention: true });

  const dot = container.querySelector('[role="status"]');
  assert.ok(dot?.className.includes('bg-orange-500'));
  assert.equal(dot?.getAttribute('aria-label'), 'tooltips.processingSessionIndicator');
  assert.equal(recordedOptionsProps[0].isProcessing, true);
});

test('a free session with news to read shows a green dot', () => {
  const { container } = renderRow({ isProcessing: false, hasBackgroundWork: false, needsAttention: true });
  const dot = container.querySelector('[role="status"]');
  assert.ok(dot?.className.includes('bg-green-500'));
  assert.equal(dot?.getAttribute('aria-label'), 'sessionTabs.free');
});

test('the time under the name is when the session last ran, or its start when nothing ran yet', () => {
  const row = (session: Record<string, unknown>) => {
    const view = render(React.createElement(SidebarSessionItem, {
      project: PROJECT, session: { ...SESSION, ...session } as unknown as SessionWithProvider, selectedSession: null,
      needsAttention: false, currentTime: NOW, isEditing: false, renameDraft: '', onRenameDraftChange: noop,
      onStartEditingSession: noop, onCancelEditingSession: noop, onSaveEditingSession: noop, onProjectSelect: noop,
      onSessionSelect: noop, onArchiveSession: noop, onDeleteSession: noop, isSelecting: false, isChecked: false,
      onToggleSessionSelected: noop, isProcessing: false, hasBackgroundWork: false, t,
    }));
    const shown = view.container.querySelector('time')?.getAttribute('datetime');
    view.unmount();
    return shown;
  };
  const createdAt = '2026-08-01T08:00:00.000Z';
  assert.equal(row({ createdAt }), '2026-08-21T09:59:00.000Z');
  assert.equal(row({ createdAt, lastActivity: undefined }), createdAt);
});
