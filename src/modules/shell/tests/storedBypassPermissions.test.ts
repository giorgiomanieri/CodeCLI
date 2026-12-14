import assert from 'node:assert/strict';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, test } from 'vitest';

import { useStoredBypassPermissions } from '@/modules/shell/hooks/useStoredBypassPermissions';
import { writeUserPreference } from '@/shared/userSettings';

const saveClaudePermissions = (permissions: { allowedTools: string[]; disallowedTools: string[]; skipPermissions: boolean }) =>
  writeUserPreference('claudePermissions', permissions);

/**
 * The terminal's --dangerously-skip-permissions follows the stored setting: switched off in the
 * chat (or by the one-time reset when the server copy arrives) the next launch has no bypass.
 * The header toggle stays a local choice until the setting itself changes.
 */

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

test('a change of the stored setting reaches a terminal already open', () => {
  saveClaudePermissions({ allowedTools: [], disallowedTools: [], skipPermissions: true });
  const { result } = renderHook(() => useStoredBypassPermissions());
  assert.equal(result.current[0], true);

  act(() => { saveClaudePermissions({ allowedTools: [], disallowedTools: [], skipPermissions: false }); });
  assert.equal(result.current[0], false);
});

test('the header toggle is kept while other preferences change', () => {
  saveClaudePermissions({ allowedTools: [], disallowedTools: [], skipPermissions: false });
  const { result } = renderHook(() => useStoredBypassPermissions());

  act(() => { result.current[1](true); });
  act(() => { saveClaudePermissions({ allowedTools: ['Read'], disallowedTools: [], skipPermissions: false }); });
  assert.equal(result.current[0], true);
});
