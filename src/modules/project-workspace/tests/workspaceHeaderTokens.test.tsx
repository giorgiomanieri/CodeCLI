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
  sessionTokens?: { input: number; output: number; cacheRead: number; cacheWrite: number } | null,
  sessionModel?: string | null,
  sessionCache?: { lastRequestAt: string; ttlMs: number; working: boolean } | null,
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
    sessionTokens={sessionTokens}
    sessionModel={sessionModel}
    sessionCache={sessionCache}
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

  it('headerShowsSessionModel', () => {
    render(header(null, 'claude-opus-5-5'));

    const badge = screen.getByText('Opus 5.5');
    assert.equal(badge.getAttribute('title'), 'claude-opus-5-5');
  });

  it('shows no model badge while the model is unknown', () => {
    const { container } = render(header(null, null));
    assert.equal(container.querySelector('[data-session-model]'), null);
  });

  it('shows the cache timer ring beside the total, and none without a timer', () => {
    const recent = new Date(Date.now() - 60_000).toISOString();
    const { container, rerender } = render(header(null, null, { lastRequestAt: recent, ttlMs: 300_000, working: false }));
    assert.match(container.querySelector('[data-cache-timer]')?.getAttribute('aria-label') ?? '', /^Cache valida ancora [34]:\d\d$/);

    rerender(header(null, null, null));
    assert.equal(container.querySelector('[data-cache-timer]'), null);
  });

  it('shows no total for a session without counts', () => {
    const { container } = render(header(null));
    assert.equal(container.textContent?.includes('Sessione:'), false);
  });
});
