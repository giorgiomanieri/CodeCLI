import { Pause, Play, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import type { CodaSession, CodaSnapshot, CodaTask } from '@/shared/types';
import { cn } from '@/shared/utils';

/** How long a pressed button waits for the session to change the task in its file. */
const CONFIRM_TIMEOUT_MS = 120_000;

type CodaPanelProps = {
  snapshot: CodaSnapshot | null;
  hasError: boolean;
  onClose: () => void;
  onOpenSession: (sessionId: string) => void;
};

/** A pressed pause or resume: the task's state when it was pressed, and what came of it. */
type PendingRequest = { pressedState: CodaTask['state']; expired: boolean; error: string | null };

const keyOf = (sessionId: string, taskId: string) => `${sessionId}:${taskId}`;

/** Used by the project workspace beside the chat on desktop: what each session of the project does, has queued and waits for. */
export function CodaPanel({ snapshot, hasError, onClose, onOpenSession }: CodaPanelProps) {
  const { t } = useTranslation();
  // Pressed buttons by session and task; one counts as sent while the file still shows the state it had when pressed.
  const [pending, setPending] = useState<Record<string, PendingRequest>>({});
  // Whether the waiting list at the bottom is unfolded.
  const [isLaterOpen, setIsLaterOpen] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => () => { timers.current.forEach((id) => window.clearTimeout(id)); }, []);

  // A request is answered once the file shows another state (or no task): forget it, so the task
  // going back to its old state later is not taken for a request still waiting.
  useEffect(() => {
    const states = new Map((snapshot?.sessions ?? []).flatMap((session) => session.tasks.map((task) => [keyOf(session.sessionId, task.id), task.state] as const)));
    setPending((all) => {
      const kept = Object.entries(all).filter(([key, request]) => states.get(key) === request.pressedState);
      return kept.length === Object.keys(all).length ? all : Object.fromEntries(kept);
    });
  }, [snapshot]);

  const press = async (session: CodaSession, task: CodaTask) => {
    const key = keyOf(session.sessionId, task.id);
    setPending((all) => ({ ...all, [key]: { pressedState: task.state, expired: false, error: null } }));
    try {
      const response = await api.codaRequest(session.sessionId, task.id, task.state === 'inPausa' ? 'resume' : 'pause');
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
        throw new Error(body.error?.message || t('coda.notSent'));
      }
      timers.current.push(window.setTimeout(() => {
        setPending((all) => (all[key] ? { ...all, [key]: { ...all[key], expired: true } } : all));
      }, CONFIRM_TIMEOUT_MS));
    } catch (error) {
      setPending((all) => ({ ...all, [key]: { pressedState: task.state, expired: true, error: (error as Error).message } }));
    }
  };

  const sessions = snapshot?.sessions ?? [];
  const waiting = [...sessions.flatMap((session) => session.waiting), ...(snapshot?.user ?? [])];
  const later = Object.entries(snapshot?.later ?? {});

  const renderTask = (session: CodaSession, task: CodaTask, queuedIndex: number) => {
    const request = pending[keyOf(session.sessionId, task.id)];
    // Still the state it had when pressed: the session has not answered yet.
    const isWaiting = Boolean(request && request.pressedState === task.state);
    const isSent = isWaiting && !request.expired;
    const notice = isWaiting && request.expired ? request.error ?? t('coda.noConfirm') : null;
    const isPaused = task.state === 'inPausa';
    const marker = task.state === 'inCorso' ? '▶' : isPaused ? '⏸' : `${queuedIndex}.`;
    return (
      <li key={task.id} data-testid={`coda-task-${session.sessionId}-${task.id}`} className="py-0.5">
        <div className="flex items-start gap-1.5">
          <span className={cn('w-5 shrink-0 text-right tabular-nums', isPaused ? 'text-muted-foreground' : 'text-foreground')}>{marker}</span>
          <span className={cn('min-w-0 flex-1 break-words', isPaused || task.state === 'inCoda' ? 'text-muted-foreground' : 'text-foreground')}>{task.text}</span>
          {!session.archived && (isSent ? (
            <span className="shrink-0 text-[11px] text-muted-foreground">{t('coda.sent')}</span>
          ) : (
            <button
              type="button"
              onClick={() => { void press(session, task); }}
              aria-label={isPaused ? t('coda.resume') : t('coda.pause')}
              title={isPaused ? t('coda.resume') : t('coda.pause')}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
            </button>
          ))}
        </div>
        {notice && <p className="ml-6 text-[11px] text-amber-700 dark:text-amber-400">{notice}</p>}
      </li>
    );
  };

  return (
    <aside data-testid="coda-panel" className="flex h-full w-80 shrink-0 flex-col border-l border-border bg-background text-[13px]">
      <div className="flex items-center justify-between border-b border-border/50 px-3 py-2">
        <h2 className="text-sm font-semibold text-foreground">{t('coda.title')}</h2>
        <button type="button" onClick={onClose} aria-label={t('coda.close')} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2">
        {hasError && <p className="text-xs text-red-600">{t('coda.error')}</p>}
        {waiting.length > 0 && (
          <section data-testid="coda-waiting" className="rounded-md border border-amber-300/60 bg-amber-50 px-2 py-1.5 dark:border-amber-500/30 dark:bg-amber-500/10">
            <h3 className="text-xs font-semibold text-amber-800 dark:text-amber-300">{t('coda.waiting')} ({waiting.length})</h3>
            <ul className="mt-1 space-y-0.5">
              {waiting.map((item, index) => <li key={index} className="text-foreground">• {item}</li>)}
            </ul>
          </section>
        )}
        {snapshot && sessions.length === 0 && <p className="text-xs text-muted-foreground">{t('coda.empty')}</p>}
        {sessions.map((session) => {
          let queued = 0;
          return (
            <section key={session.sessionId}>
              <div className="flex items-baseline justify-between gap-2">
                <button type="button" onClick={() => onOpenSession(session.sessionId)} className="truncate text-left font-semibold text-foreground hover:underline">
                  {session.name}
                </button>
                {session.updatedAt && <span className="shrink-0 text-[11px] text-muted-foreground">{session.updatedAt}</span>}
              </div>
              {session.error && <p className="text-xs text-red-600">{session.error}</p>}
              {!session.error && session.tasks.length === 0 && <p className="text-xs text-muted-foreground">{t('coda.free')}</p>}
              <ul>
                {session.tasks.map((task) => renderTask(session, task, task.state === 'inCoda' ? ++queued : 0))}
              </ul>
            </section>
          );
        })}
        {later.length > 0 && (
          <section>
            <button type="button" onClick={() => setIsLaterOpen((open) => !open)} aria-expanded={isLaterOpen} className="text-xs font-semibold text-muted-foreground hover:text-foreground">
              {isLaterOpen ? '▾' : '▸'} {t('coda.later')}
            </button>
            {isLaterOpen && later.map(([name, items]) => (
              <div key={name} className="mt-1">
                <p className="text-xs font-medium text-foreground">{name}</p>
                <ul className="text-xs text-muted-foreground">{items.map((item, index) => <li key={index}>• {item}</li>)}</ul>
              </div>
            ))}
          </section>
        )}
      </div>
    </aside>
  );
}
