import assert from 'node:assert/strict';

import React from 'react';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '@/modules/i18n';
import { normalizedToChatMessages } from '@/modules/chat/hooks/useChatMessages';
import MessageComponent from '@/modules/chat/transcript/MessageComponent';
import {
  messageTokenCounts,
  sumSessionTokens,
} from '@/modules/chat/utils/tokenUsage';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { ChatMessage, NormalizedMessage } from '@/shared/types';
import { formatTokenCount } from '@/shared/utils';

const usage = (input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
});

beforeEach(async () => {
  await i18n.changeLanguage('it');
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

describe('what a message reports', () => {
  it('reads the four counters', () => {
    expect(messageTokenCounts({ responseUsage: usage(120, 340, 5000, 70) })).toEqual({
      input: 120,
      output: 340,
      cacheRead: 5000,
      cacheWrite: 70,
    });
  });

  it('has nothing for a message without usage', () => {
    expect(messageTokenCounts({})).toBeNull();
    expect(messageTokenCounts(null)).toBeNull();
  });
});

describe('the session total', () => {
  it('countsOneResponseOnceAcrossSplitLines', () => {
    // One response the JSONL split in three rows, each with the same message.id:
    // only the last row's counters count, not their sum.
    const total = sumSessionTokens([
      { responseUsage: usage(10, 5, 100, 0), responseUsageId: 'msg_a' },
      { responseUsage: usage(10, 40, 100, 0), responseUsageId: 'msg_a' },
      { responseUsage: usage(10, 90, 300, 20), responseUsageId: 'msg_a' },
      { responseUsage: usage(20, 15), responseUsageId: 'msg_b' },
      {},
    ]);

    expect(total).toEqual({ input: 30, output: 105, cacheRead: 300, cacheWrite: 20 });
  });

  it('counts every response that names no id', () => {
    const total = sumSessionTokens([{ responseUsage: usage(1, 2) }, { responseUsage: usage(3, 4) }]);
    expect(total).toEqual({ input: 4, output: 6, cacheRead: 0, cacheWrite: 0 });
  });

  it('is zero for an empty session', () => {
    expect(sumSessionTokens([])).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  });
});

describe('formatsItalianCompact', () => {
  it('shortens counts with the Italian decimal comma', () => {
    expect(formatTokenCount(0)).toBe('0');
    expect(formatTokenCount(340)).toBe('340');
    expect(formatTokenCount(1234)).toBe('1,2K');
    expect(formatTokenCount(1000)).toBe('1K');
    expect(formatTokenCount(18000)).toBe('18K');
    expect(formatTokenCount(999999)).toBe('1M');
    expect(formatTokenCount(1100000)).toBe('1,1M');
    expect(formatTokenCount(999_600_000)).toBe('1B');
    expect(formatTokenCount(2_340_000_000)).toBe('2,3B');
    expect(formatTokenCount(1234, 'en')).toBe('1.2K');
  });
});

const normalized = (overrides: Partial<NormalizedMessage>): NormalizedMessage => ({
  id: 'row-1',
  sessionId: 'session-1',
  timestamp: '2026-08-19T12:00:00.000Z',
  provider: 'claude',
  kind: 'text',
  role: 'assistant',
  content: 'Here is the plan.',
  ...overrides,
});

const renderMessage = (message: ChatMessage) =>
  render(
    <UiPreferencesProvider>
      <MessageComponent message={message} prevMessage={null} createDiff={() => []} provider="claude" />
    </UiPreferencesProvider>,
  );

describe('the row under a response', () => {
  it('survives the conversion into a rendered message', () => {
    const [reply] = normalizedToChatMessages([normalized({ responseUsage: usage(120, 340), responseUsageId: 'msg_1' })]);
    assert.deepEqual(reply?.responseUsage, usage(120, 340));
    assert.equal(reply?.responseUsageId, 'msg_1');
  });

  it('showsPerResponseRow', () => {
    const { container } = renderMessage({
      type: 'assistant',
      content: 'Here is the plan.',
      timestamp: '2026-08-19T12:00:00.000Z',
      responseUsage: usage(1234, 340, 5000, 70),
    });

    const row = container.querySelector('[data-token-usage]');
    assert.ok(row, 'the footer must carry the token row');
    assert.equal(row?.textContent, '↑ 1,2K · ↓ 340 · cache 5,1K');
    const title = row?.getAttribute('title') ?? '';
    for (const exact of ['1234', '340', '5000', '70']) {
      assert.ok(title.includes(exact), `the tooltip must carry ${exact}: ${title}`);
    }
  });

  it('leaves the cache out when it is zero', () => {
    const { container } = renderMessage({
      type: 'assistant',
      content: 'Here is the plan.',
      timestamp: '2026-08-19T12:00:00.000Z',
      responseUsage: usage(120, 340),
    });

    assert.equal(container.querySelector('[data-token-usage]')?.textContent, '↑ 120 · ↓ 340');
  });

  it('hidesWithoutUsage', () => {
    const reply = renderMessage({
      type: 'assistant',
      content: 'Claude usage limit reached.',
      timestamp: '2026-08-19T12:00:00.000Z',
    });
    assert.equal(reply.container.querySelector('[data-token-usage]'), null);
    reply.unmount();

    const turn = renderMessage({ type: 'user', content: 'Plan the refactor.', timestamp: '2026-08-19T12:00:00.000Z' });
    assert.equal(turn.container.querySelector('[data-token-usage]'), null);
  });
});
