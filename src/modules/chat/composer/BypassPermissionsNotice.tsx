import { useTranslation } from 'react-i18next';

import { useClaudeSkipPermissions } from '@/modules/chat/hooks/useClaudeSkipPermissions';
import { useRunningBypassPermissions } from '@/shared/runningShellMode';

/**
 * Shown above the composer while the session's terminal runs with Claude's "skip permissions"
 * (--dangerously-skip-permissions, as its server says), or, with no terminal running, while the
 * stored setting would start it so: some of the terminal's questions may then show only in the
 * terminal. Its button switches the setting off; a terminal already running keeps the mode until
 * its next start, and the notice says so.
 */
export default function BypassPermissionsNotice({ sessionId = null }: { sessionId?: string | null }) {
  const { t } = useTranslation('chat');
  const { skipPermissions, disable } = useClaudeSkipPermissions();
  const running = useRunningBypassPermissions(sessionId);
  if (!(running ?? skipPermissions)) return null;
  const offFromNextStart = running === true && !skipPermissions;

  return (
    <div className="chat-content-width mx-auto px-2 sm:px-4">
      <div
        role="status"
        data-bypass-permissions-notice=""
        className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
      >
        <span>{t(offFromNextStart ? 'bypassNotice.offFromNextStart' : 'bypassNotice.text')}</span>
        {!offFromNextStart && (
          <button
            type="button"
            className="shrink-0 rounded-md px-2 py-1 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
            onClick={disable}
          >
            {t('bypassNotice.disable')}
          </button>
        )}
      </div>
    </div>
  );
}
