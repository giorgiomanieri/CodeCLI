import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, RefObject } from 'react';
import { ArrowDownIcon, ChevronUp, MessageCircleQuestion } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import OpenQuestionCard from '@/modules/chat/composer/OpenQuestionCard';
import { useIsViewportShort } from '@/modules/chat/hooks/useIsViewportShort';

/** How far above the card's own height the reader must be before it folds. */
const FOLD_MARGIN = 100;
/** Distance from the end that counts as being there. */
const END_MARGIN = 8;

type MobileOpenQuestionProps = ComponentProps<typeof OpenQuestionCard> & {
  scrollContainerRef: RefObject<HTMLDivElement>;
  isInputFocused: boolean;
  onScrollToBottom: () => void;
};

/**
 * Rendered by ChatInterface on a phone around OpenQuestionCard, with the
 * question's id as key. The card takes half of the screen, so it folds to one
 * row while the person reads further up or writes with the keyboard open.
 */
export default function MobileOpenQuestion({ scrollContainerRef, isInputFocused, onScrollToBottom, ...card }: MobileOpenQuestionProps) {
  const { t } = useTranslation('chat');
  const isViewportShort = useIsViewportShort();
  const cardRef = useRef<HTMLDivElement>(null);
  // Whether the reader is well above the end of the chat.
  const [isAway, setIsAway] = useState(false);
  // Opened by hand: it stays open until the next question.
  const [isOpened, setIsOpened] = useState(false);

  // Folding the card moves the end of the chat nearer by the card's height, and
  // opening it moves it away again: the two limits are that far apart, or the
  // card would keep folding and opening by itself.
  const readPosition = useRef(() => {});
  readPosition.current = () => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distance <= END_MARGIN) setIsAway(false);
    else if (cardRef.current && distance > cardRef.current.offsetHeight + FOLD_MARGIN) setIsAway(true);
  };
  useLayoutEffect(() => readPosition.current(), []);
  useEffect(() => {
    const container = scrollContainerRef.current;
    const onScroll = () => readPosition.current();
    container?.addEventListener('scroll', onScroll, { passive: true });
    return () => container?.removeEventListener('scroll', onScroll);
  }, [scrollContainerRef]);

  if (isOpened || !(isAway || (isInputFocused && isViewportShort))) {
    return <div ref={cardRef}><OpenQuestionCard {...card} /></div>;
  }

  return (
    <div className="mb-2 flex gap-2">
      <button
        type="button"
        aria-expanded={false}
        // Keeps the focus, and so the keyboard, where it is.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setIsOpened(true)}
        className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-card px-3 text-left text-sm text-foreground shadow-sm active:bg-accent"
      >
        <MessageCircleQuestion className="h-4 w-4 shrink-0 text-amber-500" aria-hidden />
        <span className="shrink-0 font-medium">{t('openQuestion.title')}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{card.question.text}</span>
        <ChevronUp className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {isAway && (
        <button
          type="button"
          onClick={onScrollToBottom}
          aria-label={t('input.scrollToBottom')}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground shadow-sm active:bg-accent"
        >
          <ArrowDownIcon className="h-4 w-4" aria-hidden />
        </button>
      )}
    </div>
  );
}
