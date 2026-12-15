import assert from 'node:assert/strict';

import { act, render } from '@testing-library/react';
import { beforeEach, it } from 'vitest';

import { i18n } from '@/modules/i18n';
import ComposerSessionStatus from '@/modules/chat/composer/ComposerSessionStatus';
import TokenUsageSummary from '@/modules/chat/composer/TokenUsageSummary';
import { publishSessionTokens } from '@/modules/chat/utils/tokenUsage';
import { publishSessionCache } from '@/shared/sessionCache';

beforeEach(async () => {
  await i18n.changeLanguage('it');
});

it('shows the turn and the cache ring of its session, and nothing unknown', () => {
  const { container } = render(<ComposerSessionStatus sessionId="s" turn={7} />);
  assert.equal(container.textContent, 'Turno 7');

  act(() => {
    publishSessionCache('s', { lastRequestAt: new Date(Date.now() - 60_000).toISOString(), ttlMs: 300_000, working: false });
  });
  assert.match(container.querySelector('[data-cache-timer]')?.getAttribute('aria-label') ?? '', /^Cache valida ancora [34]:\d\d$/);
});

it('one counter shows the context in use, and its tooltip what the whole session has used', () => {
  const { getByRole } = render(<TokenUsageSummary usage={{ used: 276_000 }} sessionId="t" />);
  act(() => publishSessionTokens('t', { input: 622, output: 441_000, cacheRead: 90_000, cacheWrite: 20 }));
  const chip = getByRole('button');
  assert.equal(chip.textContent, '276Kcontesto');
  const title = chip.getAttribute('title') ?? '';
  for (const exact of ['276.000', '622', '441.000', '90.000']) assert.ok(title.includes(exact), title);
});
