import { useTranslation } from 'react-i18next';

import { useClaudeSkipPermissions } from '@/modules/chat/hooks/useClaudeSkipPermissions';

/**
 * Shown above the composer for as long as Claude's "skip permissions" is on: some of the
 * terminal's questions may then show only in the terminal. Its button switches it off (from the
 * next start of the terminal).
 */
export default function BypassPermissionsNotice() {
  const { t } = useTranslation('chat');
  const { skipPermissions, disable } = useClaudeSkipPermissions();
  if (!skipPermissions) return null;

  return (
    <div className="chat-content-width mx-auto px-2 sm:px-4">
      <div
        role="status"
        data-bypass-permissions-notice=""
        className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
      >
        <span>{t('bypassNotice.text')}</span>
        <button
          type="button"
          className="shrink-0 rounded-md px-2 py-1 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
          onClick={disable}
        >
          {t('bypassNotice.disable')}
        </button>
      </div>
    </div>
  );
}
