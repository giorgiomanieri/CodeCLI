import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, test, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { Project } from '@/shared/types';

/** The queue button is a desktop one: on a phone the header has none, even with a handler. */

vi.mock('@/modules/project-workspace/WorkspaceConnectionStatus', () => ({ default: () => null }));
vi.mock('@/modules/project-workspace/WorkspaceTitle', () => ({ default: () => null }));
vi.mock('@/modules/plugins', () => ({ PluginIcon: () => null, usePlugins: () => ({ plugins: [] }) }));

const { default: WorkspaceHeader } = await import('@/modules/project-workspace/WorkspaceHeader');

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one', path: '/tmp/project-one' };

const header = (isMobile: boolean, onToggleCodaPanel?: () => void) => (
  <WorkspaceHeader
    activeTab="chat"
    setActiveTab={() => undefined}
    selectedProject={PROJECT}
    selectedSession={null}
    shouldShowBrowserTab={false}
    isMobile={isMobile}
    onMenuClick={() => undefined}
    onRenameSession={async () => true}
    codaWaitingCount={2}
    isCodaPanelOpen={false}
    onToggleCodaPanel={onToggleCodaPanel}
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

test('on desktop the Coda button shows what waits and toggles the panel', () => {
  const onToggle = vi.fn();
  render(header(false, onToggle));
  const button = screen.getByRole('button', { name: 'Coda' });
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.ok(button.textContent?.includes('2'));
  fireEvent.click(button);
  assert.equal(onToggle.mock.calls.length, 1);
});

test('the Coda button is not shown on mobile', () => {
  render(header(true, vi.fn()));
  assert.equal(screen.queryByRole('button', { name: 'Coda' }), null);
});
