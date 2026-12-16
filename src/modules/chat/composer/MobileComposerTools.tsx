import { useState } from 'react';
import { CalendarClock, EraserIcon, MessageCircleQuestion, Mic, SlidersHorizontal, SquareSlashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { PromptInputButton } from '@/modules/chat/composer/PromptInput';
import ComposerSessionStatus from '@/modules/chat/composer/ComposerSessionStatus';
import { ScheduleMessagePopover } from '@/modules/chat/composer/ScheduleMessagePopover';
import TokenUsageSummary from '@/modules/chat/composer/TokenUsageSummary';
import { MobileSheet, MobileSheetAction } from '@/modules/chat/modals/MobileSheet';
import { CodeModeToggle } from '@/modules/claude-mods';

type MobileComposerToolsProps = {
  tokenBudget: Record<string, unknown> | null;
  onShowTokenUsage?: () => void;
  sessionId?: string;
  turn?: number;
  /** Absent where there is no voice input. */
  onStartVoice?: () => void;
  onClearContext?: () => void;
  isLoading: boolean;
  onToggleCommandMenu: () => void;
  /** Absent where there are no side questions. */
  onToggleSideChat?: () => void;
  isSideChatOpen: boolean;
  hasText: boolean;
  onScheduleMessage: (scheduledFor: Date) => void;
  codeModeSessionId?: string;
};

const ROW_CLASS_NAME = 'flex min-h-12 items-center gap-3 px-3 text-sm font-medium text-foreground [&_button]:h-11 [&_button]:min-w-11';

/**
 * Rendered by ChatComposer on a phone in place of the row of small icons a
 * desktop has: the same tools, named and tall enough for a finger, in a sheet.
 */
export default function MobileComposerTools({
  tokenBudget,
  onShowTokenUsage,
  sessionId,
  turn,
  onStartVoice,
  onClearContext,
  isLoading,
  onToggleCommandMenu,
  onToggleSideChat,
  isSideChatOpen,
  hasText,
  onScheduleMessage,
  codeModeSessionId,
}: MobileComposerToolsProps) {
  const { t } = useTranslation('chat');
  // Whether the sheet is on screen.
  const [isOpen, setIsOpen] = useState(false);
  const close = () => setIsOpen(false);
  // After the sheet has given the focus back, or it would take it from what the action opens.
  const closeAndRun = (action: () => void) => () => {
    close();
    setTimeout(action, 0);
  };
  const label = t('composer.tools');

  return (
    <>
      <PromptInputButton onClick={() => setIsOpen(true)} aria-haspopup="dialog" aria-expanded={isOpen} aria-label={label}>
        <SlidersHorizontal />
      </PromptInputButton>

      {/* Kept mounted: the Code Mode switch remembers that this session was just turned off. */}
      <MobileSheet isOpen={isOpen} onClose={close} title={label} keepMounted>
        <div className={ROW_CLASS_NAME}>
          <span className="min-w-0 flex-1 first-letter:uppercase">{t('composer.contextLabel')}</span>
          <TokenUsageSummary usage={tokenBudget} sessionId={sessionId} onClick={onShowTokenUsage && closeAndRun(onShowTokenUsage)} />
          {sessionId && <ComposerSessionStatus sessionId={sessionId} turn={turn} />}
        </div>
        {/* At once, not after the sheet closes: the microphone may only be asked for by a tap. */}
        {onStartVoice && <MobileSheetAction icon={Mic} label={t('voice.input')} onClick={() => { onStartVoice(); close(); }} />}
        <MobileSheetAction icon={SquareSlashIcon} label={t('input.showAllCommands')} onClick={closeAndRun(onToggleCommandMenu)} />
        {onToggleSideChat && (
          <MobileSheetAction
            icon={MessageCircleQuestion}
            iconClassName={isSideChatOpen ? 'text-purple-500 dark:text-purple-400' : undefined}
            label={t(isSideChatOpen ? 'sideQuestion.closeSideChat' : 'sideQuestion.openSideChat')}
            aria-pressed={isSideChatOpen}
            onClick={closeAndRun(onToggleSideChat)}
          />
        )}
        {onClearContext && (
          // A running turn is still writing to the context being cleared.
          <MobileSheetAction icon={EraserIcon} label={t('misc.clearContext')} disabled={isLoading} onClick={closeAndRun(onClearContext)} />
        )}
        <div className={ROW_CLASS_NAME}>
          <CalendarClock className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">{t('schedule.trigger')}</span>
          <ScheduleMessagePopover disabled={!hasText} onSchedule={(scheduledFor) => { onScheduleMessage(scheduledFor); close(); }} />
        </div>
        {codeModeSessionId && (
          <div className={ROW_CLASS_NAME}>
            <span className="min-w-0 flex-1">{t('common:codeMode.title')}</span>
            <CodeModeToggle key={codeModeSessionId} sessionId={codeModeSessionId} />
          </div>
        )}
      </MobileSheet>
    </>
  );
}
