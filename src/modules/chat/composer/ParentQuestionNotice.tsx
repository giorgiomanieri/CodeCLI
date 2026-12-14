import { useTranslation } from 'react-i18next';
import { BellRingIcon } from 'lucide-react';

type ParentQuestionNoticeProps = {
  /** Opens the main session, where the question is answered. */
  onOpenParent: () => void;
};

/**
 * Rendered by ChatInterface in a subagent view while the main session's
 * terminal waits on a question: "Domanda in attesa nella sessione principale"
 * and a button that goes there.
 */
export default function ParentQuestionNotice({ onOpenParent }: ParentQuestionNoticeProps) {
  const { t } = useTranslation('chat');
  return (
    <div
      role="status"
      className="mx-3 mb-3 flex items-center gap-3 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <BellRingIcon className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{t('subagentView.parentQuestion')}</span>
      <button
        type="button"
        onClick={onOpenParent}
        className="border-current/30 shrink-0 rounded-md border px-2 py-1 text-xs font-medium hover:bg-amber-100 dark:hover:bg-amber-900/50"
      >
        {t('subagentView.openParent')}
      </button>
    </div>
  );
}
