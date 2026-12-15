import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronUp } from 'lucide-react';

import { cn } from '@/shared/utils';
import TodoList from '@/modules/chat/tools/ContentRenderers/TodoList';
import type { TaskProgress } from '@/modules/chat/utils/taskProgress';

/** How long the full bar stays once the last activity is done. */
const DONE_MS = 5000;

type TaskProgressBarProps = {
  progress: TaskProgress | null;
  /** Whether the agent is at work: a list left open before the latest message shows only then. */
  isProcessing: boolean;
};

/**
 * How far the agent is in its list of activities: one segment each, filled as
 * they are completed, and the list itself on a click. Nothing is drawn without
 * a list, nor for one that was already complete when the session was opened.
 *
 * Rendered by chat's ChatComposer above the input.
 */
export default function TaskProgressBar({ progress, isProcessing }: TaskProgressBarProps) {
  const { t } = useTranslation('chat');
  const listId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [isCelebrating, setIsCelebrating] = useState(false);
  const wasUnfinished = useRef(false);

  const todos = progress?.todos ?? [];
  const done = todos.filter((todo) => todo.status === 'completed').length;
  const isComplete = todos.length > 0 && done === todos.length;
  const isUnfinished = todos.length > 0 && !isComplete;

  useEffect(() => {
    if (isUnfinished) {
      wasUnfinished.current = true;
      setIsCelebrating(false);
      return undefined;
    }
    if (!isComplete || !wasUnfinished.current) return undefined;
    wasUnfinished.current = false;
    setIsCelebrating(true);
    const timer = setTimeout(() => setIsCelebrating(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [isComplete, isUnfinished]);

  if (!progress || !(isUnfinished ? isProcessing || !progress.isFollowed : isCelebrating)) return null;

  const current = todos.find((todo) => todo.status === 'in_progress') ?? todos.find((todo) => todo.status !== 'completed');
  const text = isComplete ? t('taskProgress.allDone') : current?.activeForm || current?.content || '';

  return (
    <div className="rounded-lg border border-border/50 bg-card">
      {isOpen && (
        <div id={listId} className="max-h-60 overflow-y-auto border-b border-border/50 px-3 py-2">
          <TodoList todos={todos} />
        </div>
      )}
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        title={t(isOpen ? 'taskProgress.hideList' : 'taskProgress.showList')}
        onClick={() => setIsOpen((open) => !open)}
        className="block w-full px-3 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="flex-shrink-0 font-medium tabular-nums text-foreground">
            {t('taskProgress.count', { done, total: todos.length })}
          </span>
          <span aria-hidden>·</span>
          <span className="min-w-0 flex-1 truncate">{text}</span>
          <ChevronUp className={cn('h-3.5 w-3.5 flex-shrink-0 transition-transform', isOpen && 'rotate-180')} aria-hidden />
        </span>
        <span
          role="progressbar"
          aria-label={t('taskProgress.label')}
          aria-valuemin={0}
          aria-valuemax={todos.length}
          aria-valuenow={done}
          className={cn('mt-1 flex h-1 overflow-hidden rounded-full', todos.length <= 30 && 'gap-0.5')}
        >
          {todos.map((todo, index) => (
            <span
              key={todo.id ?? index}
              className={cn(
                'h-full min-w-0 flex-1 transition-colors duration-500',
                todo.status === 'completed'
                  ? isComplete ? 'bg-emerald-500' : 'bg-primary'
                  : todo === current && isProcessing ? 'animate-pulse bg-primary/50' : 'bg-muted-foreground/20',
              )}
            />
          ))}
        </span>
      </button>
    </div>
  );
}
