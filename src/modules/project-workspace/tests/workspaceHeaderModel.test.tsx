import assert from 'node:assert/strict';

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, it, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import type { Project } from '@/shared/types';

vi.mock('@/modules/project-workspace/WorkspaceConnectionStatus', () => ({ default: () => null }));
vi.mock('@/modules/project-workspace/WorkspaceTitle', () => ({ default: () => null }));
vi.mock('@/modules/project-workspace/WorkspaceTabs', () => ({ default: () => null }));

const { default: WorkspaceHeader } = await import('@/modules/project-workspace/WorkspaceHeader');

beforeEach(async () => {
  await i18n.changeLanguage('it');
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

const PROJECT: Project = { projectId: 'project-1', displayName: 'Project One', fullPath: '/tmp/project-one', path: '/tmp/project-one' };

const header = (
  sessionModel?: string | null,
) => (
  <WorkspaceHeader
    activeTab="chat"
    setActiveTab={() => undefined}
    selectedProject={PROJECT}
    selectedSession={null}
    shouldShowBrowserTab={false}
    isMobile={false}
    onMenuClick={() => undefined}
    onRenameSession={async () => true}
    sessionModel={sessionModel}
  />
);

describe('the header', () => {
  it('headerShowsSessionModel', () => {
    render(header('claude-opus-5-5'));

    const badge = screen.getByText('Opus 5.5');
    assert.equal(badge.getAttribute('title'), 'claude-opus-5-5');
  });

  it('shows no model badge while the model is unknown', () => {
    const { container } = render(header(null));
    assert.equal(container.querySelector('[data-session-model]'), null);
  });
});