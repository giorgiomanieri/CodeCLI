import { useTranslation } from 'react-i18next';
import { BellRingIcon, XIcon } from 'lucide-react';

import type { TerminalAttention } from '@/modules/chat/hooks/useTerminalAttention';

type TerminalAttentionNoticeProps = {
  attention: TerminalAttention;
  /** Brings the hidden terminal back; absent outside split view. */
  onShowShell?: () => void;
  onDismiss: () => void;
};

/**
 * Rendered by ChatInterface above the composer in split view when Claude Code
 * in the (possibly hidden) terminal waits for the person: a permission prompt,
 * an idle prompt, or any other `Notification` hook message.
 */
export default function TerminalAttentionNotice({ attention, onShowShell, onDismiss }: TerminalAttentionNoticeProps) {
  const { t } = useTranslation('chat');

  const text = attention.notificationType === 'permission_prompt'
    ? t('terminalHooks.attention.permissionPrompt')
    : attention.notificationType === 'idle_prompt'
      ? t('terminalHooks.attention.idlePrompt')
      : attention.message || t('terminalHooks.attention.fallback');

  return (
    <div
      role="status"
      className="mb-3 flex items-center gap-3 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <BellRingIcon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{text}</span>
      <button
        type="button"
        onClick={() => {
          onShowShell?.();
          onDismiss();
        }}
        className="border-current/30 shrink-0 rounded-md border px-2 py-1 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
      >
        {t('terminalHooks.showTerminal')}
      </button>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('terminalHooks.dismiss')}
        title={t('terminalHooks.dismiss')}
        className="shrink-0 rounded p-1 hover:bg-amber-100 dark:hover:bg-amber-900/50"
      >
        <XIcon className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}
