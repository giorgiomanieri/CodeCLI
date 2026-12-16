import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldQuestionIcon } from 'lucide-react';

import { isTypedAnswerOption, translateTerminalText } from '@/modules/chat/utils/terminalDialogText';
import type { TuiDialog } from '@/shared/types';

type TerminalDialogCardProps = {
  dialog: TuiDialog;
  /** Chooses an option in the terminal (null: just Enter); resolves false when it did not get there. */
  onAnswer: (dialogId: string, optionIndex: number | null) => Promise<boolean>;
  /** Opens the terminal panel; absent when there is no terminal to open. */
  onShowShell?: () => void;
};

/**
 * Rendered by ChatInterface above the composer while the hidden Claude Code terminal waits on a
 * dialog of its own (folder trust, a permission, a menu): its text and one button per option.
 * Mounted with the dialog's id as key, so every question starts with fresh state.
 */
export default function TerminalDialogCard({ dialog, onAnswer, onShowShell }: TerminalDialogCardProps) {
  const { t } = useTranslation('chat');
  // Which button was pressed, until the terminal leaves the dialog: a second press would answer the next one.
  const [answering, setAnswering] = useState(false);
  // The answer did not reach the terminal, so the person knows to try again.
  const [failed, setFailed] = useState(false);

  const answer = async (optionIndex: number | null) => {
    setAnswering(true);
    setFailed(false);
    const answered = await onAnswer(dialog.id, optionIndex).catch(() => false);
    if (!answered) {
      setAnswering(false);
      setFailed(true);
    }
  };

  const buttonClass = 'flex w-full flex-col items-start rounded-md border border-border bg-background px-3 py-2 text-left text-sm '
    + 'transition-colors hover:bg-accent disabled:opacity-50';

  return (
    <div
      role="alertdialog"
      aria-label={t('terminalDialog.title')}
      className="mb-3 rounded-lg border border-amber-300/60 bg-card p-3 text-sm text-foreground dark:border-amber-500/40"
    >
      <div className="mb-2 flex items-center gap-2 font-medium">
        <ShieldQuestionIcon className="h-4 w-4 shrink-0 text-amber-500" aria-hidden />
        <span className="min-w-0 flex-1">{t('terminalDialog.title')}</span>
        {onShowShell && (
          <button type="button" onClick={onShowShell} className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent">
            {t('terminalDialog.openTerminal')}
          </button>
        )}
      </div>
      <div className="mb-3 max-h-64 space-y-1.5 overflow-y-auto text-muted-foreground">
        {dialog.body.map((paragraph, index) => (
          <p key={index} className="whitespace-pre-wrap break-words">{translateTerminalText(paragraph, t)}</p>
        ))}
      </div>
      <div className="space-y-1.5">
        {dialog.options.length === 0 ? (
          <button type="button" disabled={answering} onClick={() => { void answer(null); }} className={buttonClass}>
            {t('terminalDialog.continue')}
          </button>
        ) : dialog.options.map((option, index) => (onShowShell && isTypedAnswerOption(option.label) ? (
          // Choosing it only moves the terminal's cursor there: the answer has to be typed.
          <button key={`${index}-${option.label}`} type="button" disabled={answering} onClick={onShowShell} className={buttonClass}>
            <span className="font-medium">{t('terminalHooks.answerInTerminal')}</span>
          </button>
        ) : (
          <button
            key={`${index}-${option.label}`}
            type="button"
            disabled={answering}
            onClick={() => { void answer(index); }}
            className={buttonClass}
          >
            <span className="font-medium">{translateTerminalText(option.label, t)}</span>
            {option.description && <span className="text-xs text-muted-foreground">{translateTerminalText(option.description, t)}</span>}
          </button>
        )))}
      </div>
      {failed && <p role="alert" className="mt-2 text-xs text-red-500">{t('terminalDialog.answerFailed')}</p>}
    </div>
  );
}
