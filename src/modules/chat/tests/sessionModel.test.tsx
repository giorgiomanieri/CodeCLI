import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { test } from 'vitest';

import { publishSessionModel, useSessionModel } from '@/modules/chat/utils/sessionModel';

test('the header hears of the model the chat publishes, and forgets it with the session', () => {
  const { result } = renderHook(() => useSessionModel('s1'));
  assert.equal(result.current, null);

  act(() => publishSessionModel('s1', 'claude-opus-5-5'));
  assert.equal(result.current, 'claude-opus-5-5');

  act(() => publishSessionModel('other', 'claude-haiku-5-5'));
  assert.equal(result.current, 'claude-opus-5-5', 'another session does not change it');

  act(() => publishSessionModel('s1', null));
  assert.equal(result.current, null);
});
