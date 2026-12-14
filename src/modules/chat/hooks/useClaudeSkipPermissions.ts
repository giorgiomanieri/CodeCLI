import { useCallback, useEffect, useState } from 'react';

import { getClaudeSettings, saveClaudePermissions } from '@/modules/chat/utils/chatStorage';
import { subscribeToUserPreferences } from '@/shared/userSettings';

/**
 * Claude's stored "skip permissions" (the terminal starts with --dangerously-skip-permissions),
 * kept current across every change of the preference, and a way to switch it off that keeps
 * the rest of the permissions as they are.
 */
export function useClaudeSkipPermissions(): { skipPermissions: boolean; disable: () => void } {
  const [skipPermissions, setSkipPermissions] = useState(() => getClaudeSettings().skipPermissions);

  useEffect(() => {
    setSkipPermissions(getClaudeSettings().skipPermissions);
    return subscribeToUserPreferences(() => setSkipPermissions(getClaudeSettings().skipPermissions));
  }, []);

  const disable = useCallback(() => {
    const { allowedTools, disallowedTools } = getClaudeSettings();
    saveClaudePermissions({ allowedTools, disallowedTools, skipPermissions: false });
  }, []);

  return { skipPermissions, disable };
}
