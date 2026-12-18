import { Pause, Play, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import type { CodaSession, CodaSnapshot, CodaTask } from '@/shared/types';
import { cn } from '@/shared/utils';
import { readUserPreference, writeUserPreference } from '@/shared/userSettings';

/** How long a pressed button waits for the session to change the task in its file. */
const CONFIRM_TIMEOUT_MS = 120_000;
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 220;
/** Room the chat beside the panel always keeps, however wide the panel is dragged. */
const CHAT_MIN_WIDTH = 280;
/** Pixels an arrow key moves the edge by. */
const KEYBOARD_STEP = 24;

/** The width within bounds: at least MIN_WIDTH, and never so wide that the chat beside it gets less than CHAT_MIN_WIDTH. */
const clampWidth = (value: unknown, rowWidth: number | null): number => {
  const width = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_WIDTH;
  const max = rowWidth && rowWidth > 0 ? Math.max(MIN_WIDTH, rowWidth - CHAT_MIN_WIDTH) : Number.POSITIVE_INFINITY;
  return Math.round(Math.min(max, Math.max(MIN_WIDTH, width)));
};

type CodaPanelProps = {
  snapshot: CodaSnapshot | null;
  hasError: boolean;
  onClose: () => void;
  onOpenSession: (sessionId: string) => void;
};

/** A pressed pause or resume: the task's state when it was pressed, and what came of it. */
type PendingRequest = { pressedState: CodaTask['state']; expired: boolean; error: string | null };

const keyOf = (sessionId: string, taskId: string) => `${sessionId}:${taskId}`;
/** The source of the project file's `utente` items, as the server names it. */
const USER_SOURCE = 'utente';
/** One "waiting for you" item with the file it comes from, so its ✕ hides the right one. */
type WaitingItem = { source: string; text: string };
const waitingKeyOf = (item: WaitingItem) => `${item.source}\n${item.text}`;

/**
 * Used by the project workspace beside the chat on desktop: what each session of the project does, has queued and waits for.
 * Its width is set by dragging its left edge (or with the arrow keys on it) and kept as a preference.
 */
export function CodaPanel({ snapshot, hasError, onClose, onOpenSession }: CodaPanelProps) {
  const { t } = useTranslation();
  // Pressed buttons by session and task; one counts as sent while the file still shows the state it had when pressed.
  const [pending, setPending] = useState<Record<string, PendingRequest>>({});
  // Whether the waiting list at the bottom is unfolded.
  const [isLaterOpen, setIsLaterOpen] = useState(false);
  const timers = useRef<number[]>([]);
  // The waiting items removed with ✕ that the next read may still show: they stay out of sight meanwhile.
  const [removed, setRemoved] = useState<Set<string>>(() => new Set());
  // Why the last ✕ did not work, shown under the waiting list until the next one.
  const [removeError, setRemoveError] = useState<string | null>(null);
  // The width the person dragged the panel to; kept as a preference so it opens the same next time.
  const [width, setWidth] = useState(() => clampWidth(readUserPreference('codaPanelWidth', DEFAULT_WIDTH), null));
  const panelRef = useRef<HTMLElement>(null);

  const rowWidth = () => panelRef.current?.parentElement?.getBoundingClientRect().width ?? null;

  const handleResizeStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    if (!panel) return;
    event.preventDefault();
    const right = panel.getBoundingClientRect().right;
    const row = rowWidth();
    let latest = width;
    const handleMove = (moveEvent: PointerEvent) => {
      latest = clampWidth(right - moveEvent.clientX, row);
      setWidth(latest);
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      writeUserPreference('codaPanelWidth', latest);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }, [width]);

  const handleResizeKey = (event: KeyboardEvent<HTMLDivElement>) => {
    // The edge is on the left: moving it left widens the panel.
    const step = event.key === 'ArrowLeft' ? KEYBOARD_STEP : event.key === 'ArrowRight' ? -KEYBOARD_STEP : 0;
    if (!step) return;
    event.preventDefault();
    const next = clampWidth(width + step, rowWidth());
    setWidth(next);
    writeUserPreference('codaPanelWidth', next);
  };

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

  // Once the queue no longer has a removed item, it is forgotten: the same text written again later shows.
  useEffect(() => {
    const present = new Set([
      ...(snapshot?.sessions ?? []).flatMap((session) => session.waiting.map((text) => waitingKeyOf({ source: session.sessionId, text }))),
      ...(snapshot?.user ?? []).map((text) => waitingKeyOf({ source: USER_SOURCE, text })),
    ]);
    setRemoved((all) => {
      const kept = [...all].filter((key) => present.has(key));
      return kept.length === all.size ? all : new Set(kept);
    });
  }, [snapshot]);

  const removeWaiting = async (item: WaitingItem) => {
    if (!snapshot) return;
    const key = waitingKeyOf(item);
    setRemoveError(null);
    setRemoved((all) => new Set(all).add(key));
    try {
      const response = await api.codaHideWaiting(snapshot.projectPath, item.source, item.text);
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
        throw new Error(body.error?.message || t('coda.notRemoved'));
      }
    } catch (error) {
      setRemoved((all) => { const next = new Set(all); next.delete(key); return next; });
      setRemoveError((error as Error).message || t('coda.notRemoved'));
    }
  };

  const sessions = snapshot?.sessions ?? [];
  const waiting: WaitingItem[] = [
    ...sessions.flatMap((session) => session.waiting.map((text) => ({ source: session.sessionId, text }))),
    ...(snapshot?.user ?? []).map((text) => ({ source: USER_SOURCE, text })),
  ].filter((item) => !removed.has(waitingKeyOf(item)));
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
    <aside ref={panelRef} data-testid="coda-panel" style={{ width }} className="relative flex h-full shrink-0 flex-col border-l border-border bg-background text-[13px]">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('coda.resize')}
        aria-valuenow={width}
        tabIndex={0}
        className="absolute inset-y-0 left-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize transition-colors hover:bg-primary/40 focus-visible:bg-primary/40 focus-visible:outline-none"
        onPointerDown={handleResizeStart}
        onKeyDown={handleResizeKey}
      />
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
              {waiting.map((item) => (
                <li key={waitingKeyOf(item)} className="group flex items-start gap-1.5 text-foreground">
                  <span className="min-w-0 flex-1 break-words">• {item.text}</span>
                  <button
                    type="button"
                    onClick={() => { void removeWaiting(item); }}
                    aria-label={t('coda.remove')}
                    title={t('coda.remove')}
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-amber-800/70 hover:bg-amber-200/60 hover:text-foreground dark:text-amber-300/70 dark:hover:bg-amber-500/20"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </li>
              ))}
            </ul>
            {removeError && <p className="mt-1 text-[11px] text-red-600">{removeError}</p>}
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
