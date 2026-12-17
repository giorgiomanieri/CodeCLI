import { useTranslation } from 'react-i18next';
import { BellRingIcon, XIcon } from 'lucide-react';

import type { TerminalAttention } from '@/modules/chat/hooks/useTerminalAttention';

type TerminalAttentionNoticeProps = {
  attention: TerminalAttention;
  /** What Claude asks, when the question is in the chat. */
  question?: string;
  /** Takes the person to the question in the chat; absent when it waits in the terminal. */
  onShowQuestion?: () => void;
  /** Opens the terminal panel; absent when there is no terminal to open. */
  onShowShell?: () => void;
  onDismiss: () => void;
};

/**
 * Rendered by ChatInterface above the composer when Claude Code in the
 * terminal waits for the person and no permission card is pending in the
 * chat: "Il terminale aspetta un input" and a button that opens the terminal
 * panel, or, for a question written in the chat, one that goes there.
 */
export default function TerminalAttentionNotice({ attention, question, onShowQuestion, onShowShell, onDismiss }: TerminalAttentionNoticeProps) {
  const { t } = useTranslation('chat');
  // A question held for the chat that ended without its answer (expired, or
  // closed in the terminal) says so; any other alert says the terminal waits.
  const text = onShowQuestion
    ? t('terminalHooks.attention.questionInChat')
    : attention.notificationType === 'permission_expired'
    ? t('terminalHooks.attention.questionExpired')
    : attention.notificationType === 'permission_cancelled'
      ? t('terminalHooks.attention.questionClosed')
      : t('terminalHooks.attention.waitingForInput');

  return (
    <div
      role="status"
      className="mb-3 flex items-center gap-3 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <BellRingIcon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        {text}
        {question && <span className="mt-0.5 line-clamp-2 break-words font-medium">{question}</span>}
      </span>
      <button
        type="button"
        onClick={() => {
          (onShowQuestion ?? onShowShell)?.();
          onDismiss();
        }}
        className="border-current/30 shrink-0 rounded-md border px-2 py-1 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
      >
        {t(onShowQuestion ? 'terminalHooks.showQuestion' : 'terminalHooks.showTerminal')}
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
