import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageCircleQuestion, X } from 'lucide-react';

import { useIsMobileChat } from '@/modules/chat/context/MobileChatContext';
import type { OpenQuestion, QuestionOption } from '@/modules/chat/utils/openQuestion';

type OpenQuestionCardProps = {
  question: OpenQuestion;
  /** Sends the answer as the person's message; resolves when the send ended, well or not. */
  onAnswer: (text: string) => Promise<void>;
  onDismiss: () => void;
};

/**
 * Rendered by ChatInterface, on a phone through MobileOpenQuestion, above the composer when Claude's last message ends
 * with a question: its text and one button per answer. Mounted with the
 * question's id as key, so every question starts with fresh state.
 */
export default function OpenQuestionCard({ question, onAnswer, onDismiss }: OpenQuestionCardProps) {
  const { t } = useTranslation('chat');
  const isMobile = useIsMobileChat();
  // A second press while the first is on its way would answer twice.
  const [answering, setAnswering] = useState(false);
  const options: QuestionOption[] = question.options === 'yes-no'
    ? [{ label: t('openQuestion.yes') }, { label: t('openQuestion.no') }]
    : question.options;
  const isRow = question.options === 'yes-no';

  const answer = async (text: string) => {
    setAnswering(true);
    try {
      await onAnswer(text);
    } finally {
      setAnswering(false);
    }
  };

  return (
    <div
      role="group"
      aria-label={t('openQuestion.title')}
      className="mb-3 rounded-lg border border-border bg-card p-3 text-sm text-foreground shadow-sm"
    >
      <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
        <MessageCircleQuestion className="h-4 w-4 shrink-0 text-amber-500" aria-hidden />
        <span className="min-w-0 flex-1">{t('openQuestion.title')}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('terminalHooks.dismiss')}
          className={`rounded text-muted-foreground hover:bg-accent ${isMobile ? '-my-3 -mr-3 flex h-11 w-11 items-center justify-center' : 'p-1'}`}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className="mb-3 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[15px] font-medium leading-6">{question.text}</p>
      <div className={isRow ? 'flex gap-2' : 'max-h-72 space-y-2 overflow-y-auto'}>
        {options.map((option) => (
          <button
            key={option.label}
            type="button"
            disabled={answering}
            onClick={() => { void answer(option.label); }}
            className={`flex ${isMobile ? 'min-h-11' : 'min-h-10'} flex-col justify-center rounded-md border border-border bg-background px-3 py-2 text-sm transition-colors hover:bg-accent disabled:opacity-50 ${
              isRow ? 'min-w-24 items-center' : 'w-full items-start text-left'
            }`}
          >
            <span className="font-medium">{option.label}</span>
            {option.description && <span className="text-xs text-muted-foreground">{option.description}</span>}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t('openQuestion.orWrite')}</p>
    </div>
  );
}
