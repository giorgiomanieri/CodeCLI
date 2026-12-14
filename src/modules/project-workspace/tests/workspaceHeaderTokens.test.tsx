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

const header = (sessionTokens?: { input: number; output: number; cacheRead: number; cacheWrite: number } | null) => (
  <WorkspaceHeader
    activeTab="chat"
    setActiveTab={() => undefined}
    selectedProject={PROJECT}
    selectedSession={null}
    shouldShowBrowserTab={false}
    isMobile={false}
    onMenuClick={() => undefined}
    onRenameSession={async () => true}
    sessionTokens={sessionTokens}
  />
);

describe('the header', () => {
  it('headerShowsSessionTotal', () => {
    render(header({ input: 30, output: 18000, cacheRead: 300, cacheWrite: 20 }));

    const total = screen.getByText('Sessione: ↑ 30 · ↓ 18k');
    const title = total.getAttribute('title') ?? '';
    for (const exact of ['30', '18000', '300', '20']) {
      assert.ok(title.includes(exact), `the tooltip must carry ${exact}: ${title}`);
    }
  });

  it('shows no total for a session without counts', () => {
    const { container } = render(header(null));
    assert.equal(container.textContent?.includes('Sessione:'), false);
  });
});
