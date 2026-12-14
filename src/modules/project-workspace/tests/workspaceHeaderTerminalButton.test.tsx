import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { Project } from '@/shared/types';

/**
 * The header's terminal button belongs to the chat of a Claude session only:
 * without a toggle handler it is not rendered at all, never shown inert.
 */

vi.mock('@/modules/project-workspace/WorkspaceConnectionStatus', () => ({ default: () => null }));
vi.mock('@/modules/project-workspace/WorkspaceTitle', () => ({ default: () => null }));
vi.mock('@/modules/project-workspace/WorkspaceTabs', () => ({ default: () => null }));

const { default: WorkspaceHeader } = await import('@/modules/project-workspace/WorkspaceHeader');

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one', path: '/tmp/project-one' };

const header = (props: { onToggleTerminalPanel?: () => void; isTerminalPanelOpen?: boolean }) => (
  <WorkspaceHeader
    activeTab="chat"
    setActiveTab={() => undefined}
    selectedProject={PROJECT}
    selectedSession={null}
    shouldShowTasksTab={false}
    shouldShowBrowserTab={false}
    isMobile={false}
    onMenuClick={() => undefined}
    onRenameSession={async () => true}
    {...props}
  />
);

beforeEach(async () => {
  await i18n.changeLanguage('it');
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

test('without a toggle handler there is no terminal button', () => {
  render(header({}));

  assert.equal(screen.queryByRole('button', { name: 'Terminale' }), null);
});

test('with a toggle handler the terminal button shows its state and calls the handler', () => {
  const onToggle = vi.fn();
  render(header({ onToggleTerminalPanel: onToggle, isTerminalPanelOpen: true }));

  const button = screen.getByRole('button', { name: 'Terminale' });
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  fireEvent.click(button);
  assert.equal(onToggle.mock.calls.length, 1);
});
