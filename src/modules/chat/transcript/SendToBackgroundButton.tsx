import { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SquareArrowDownRightIcon } from 'lucide-react';

import { cn } from '@/shared/utils';
import { RunningToolContext } from '@/modules/chat/context/RunningToolContext';
import type { ChatMessage } from '@/shared/types';

/** How long the button stays pressed: past it the command did not move, and it can be asked again. */
const REQUEST_MS = 4000;

/**
 * Moves the running command to the background, as Ctrl+B in the terminal.
 * Rendered by MessageComponent and ToolGroupContainer beside the row of a tool
 * call; it draws nothing unless that call is the one running now.
 */
export default function SendToBackgroundButton({ messages }: { messages: readonly ChatMessage[] }) {
  const { t } = useTranslation('chat');
  const running = useContext(RunningToolContext);
  const [isRequested, setIsRequested] = useState(false);

  useEffect(() => {
    if (!isRequested) return undefined;
    const timer = setTimeout(() => setIsRequested(false), REQUEST_MS);
    return () => clearTimeout(timer);
  }, [isRequested]);

  if (!running || !messages.some((message) => message.toolId === running.toolId)) return null;
  const label = t('claudeStatus.sendToBackground');

  return (
    <button
      type="button"
      onClick={() => {
        setIsRequested(true);
        running.sendToBackground();
      }}
      disabled={isRequested}
      aria-label={label}
      title={label}
      className={cn(
        'flex h-6 flex-shrink-0 items-center gap-1 rounded-md border border-border/60 px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground',
        isRequested && 'animate-pulse text-purple-600 dark:text-purple-300',
      )}
    >
      <SquareArrowDownRightIcon className="h-3.5 w-3.5" aria-hidden />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}
