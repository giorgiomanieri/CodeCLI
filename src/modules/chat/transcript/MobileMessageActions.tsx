import { useEffect, useState } from 'react';
import { Check, Copy, FileCode2, FileText, GitBranchIcon, MoreHorizontal, PencilIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { MobileSheet, MobileSheetAction } from '@/modules/chat/modals/MobileSheet';
import MessageSpeakControl from '@/modules/chat/transcript/MessageSpeakControl';
import { convertMarkdownToPlainText } from '@/modules/chat/utils/markdownToPlainText';
import { copyTextToClipboard } from '@/shared/utils';

const COPY_SUCCESS_TIMEOUT_MS = 2000;
const BUTTON_CLASS_NAME = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground active:bg-accent';

type MobileMessageActionsProps = {
  content: string;
  messageType: 'user' | 'assistant';
  /** When the message was sent; empty in a group, where only the first one says it. */
  time: string;
  /** Absent where the message cannot be replaced. */
  onEdit?: () => void;
  /** Absent where the conversation cannot be branched here. */
  onFork?: () => void;
};

/**
 * Rendered by MessageComponent under a message on a phone, where there is no
 * pointer to bring up small buttons: copying is one tap, the rest is in a sheet.
 */
export default function MobileMessageActions({ content, messageType, time, onEdit, onFork }: MobileMessageActionsProps) {
  const { t } = useTranslation('chat');
  // Whether the sheet with the other actions is on screen.
  const [isOpen, setIsOpen] = useState(false);
  // True for a moment after copying, to show that it worked.
  const [isCopied, setIsCopied] = useState(false);
  const isAssistant = messageType === 'assistant';

  useEffect(() => {
    if (!isCopied) return undefined;
    const timer = setTimeout(() => setIsCopied(false), COPY_SUCCESS_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);

  const copy = async (text: string) => {
    if (await copyTextToClipboard(text)) setIsCopied(true);
  };
  // After the sheet has given the focus back: the fallback copy and the edit need it.
  const closeAndRun = (action: () => void) => () => {
    setIsOpen(false);
    setTimeout(action, 0);
  };
  const copyLabel = t(isCopied ? 'copyMessage.copied' : 'copyMessage.copy');
  const moreLabel = t('sidebar:header.more');

  return (
    <div className={`flex items-center text-xs text-muted-foreground ${isAssistant ? '-ml-3' : '-mb-2 -mr-3 justify-end'}`}>
      {!isAssistant && <span className="mr-1">{time}</span>}
      <button
        type="button"
        onClick={() => void copy(isAssistant ? content : convertMarkdownToPlainText(content))}
        aria-label={copyLabel}
        className={BUTTON_CLASS_NAME}
      >
        {isCopied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
      </button>
      {isAssistant && (
        <span className="inline-flex [&_button]:h-11 [&_button]:w-11 [&_button]:justify-center">
          <MessageSpeakControl content={content} />
        </span>
      )}
      {(isAssistant || onEdit || onFork) && (
        <button type="button" onClick={() => setIsOpen(true)} aria-haspopup="dialog" aria-expanded={isOpen} aria-label={moreLabel} className={BUTTON_CLASS_NAME}>
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </button>
      )}
      {isAssistant && <span className="ml-1">{time}</span>}

      <MobileSheet isOpen={isOpen} onClose={() => setIsOpen(false)} title={moreLabel}>
        {isAssistant && (
          <>
            <MobileSheetAction icon={FileCode2} label={t('copyMessage.copyAsMarkdown')} onClick={closeAndRun(() => void copy(content))} />
            <MobileSheetAction icon={FileText} label={t('copyMessage.copyAsText')} onClick={closeAndRun(() => void copy(convertMarkdownToPlainText(content)))} />
          </>
        )}
        {onEdit && <MobileSheetAction icon={PencilIcon} label={t('message.editAndResend')} onClick={closeAndRun(onEdit)} />}
        {onFork && <MobileSheetAction icon={GitBranchIcon} label={t('message.forkFromHere')} onClick={closeAndRun(onFork)} />}
      </MobileSheet>
    </div>
  );
}
