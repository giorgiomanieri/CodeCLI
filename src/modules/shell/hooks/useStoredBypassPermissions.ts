import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import { getClaudeSettings } from '@/modules/chat';
import { subscribeToUserPreferences } from '@/shared/userSettings';

/**
 * Whether this terminal launches with --dangerously-skip-permissions: seeded from Claude's
 * stored "skip permissions", and following every change of it (the server copy arriving after
 * the first paint, the one-time reset, the chat's "Disattiva") from the next launch. The header
 * toggle (the setter) stays a local choice until the stored setting itself changes again.
 */
export function useStoredBypassPermissions(): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [bypassPermissions, setBypassPermissions] = useState(() => getClaudeSettings().skipPermissions);
  const storedRef = useRef(bypassPermissions);

  useEffect(() => subscribeToUserPreferences(() => {
    const stored = getClaudeSettings().skipPermissions;
    if (stored === storedRef.current) return;
    storedRef.current = stored;
    setBypassPermissions(stored);
  }), []);

  return [bypassPermissions, setBypassPermissions];
}
