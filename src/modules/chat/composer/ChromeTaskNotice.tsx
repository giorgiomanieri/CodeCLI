import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiJson } from '@/shared/api';
import { useWebSocket } from '@/shared/context/WebSocketContext';

type RunningChromeTask = { id: string; sessionId: string; startedAt: number };

/**
 * Rendered by ChatInterface above the composer while a helper of this session works in the person's
 * own Chrome: it says so and stops it. Nothing otherwise.
 */
export default function ChromeTaskNotice({ sessionId }: { sessionId: string | null }) {
  const { t } = useTranslation('chat');
  const { subscribe } = useWebSocket();
  // Every session's running tasks, so a switch of session needs no new request to show or hide the notice.
  const [tasks, setTasks] = useState<RunningChromeTask[]>([]);
  // Locks the button while the server ends the helper.
  const [isStopping, setIsStopping] = useState(false);
  // Without it a Stop that failed would look like one that worked.
  const [hasFailed, setHasFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const body = await readApiJson<{ data: { tasks: RunningChromeTask[] } }>(await api.chromeTasks.list());
      setTasks(body.data.tasks);
    } catch {
      // Asked again at the next change or reconnection.
    }
  }, []);

  useEffect(() => {
    void load();
    return subscribe((event) => {
      if (event.kind === 'chrome_tasks_changed' || event.kind === 'websocket_reconnected') void load();
    });
  }, [load, subscribe]);

  const own = tasks.filter((task) => task.sessionId === sessionId);
  if (!sessionId || own.length === 0) return null;

  const stop = async () => {
    setIsStopping(true);
    setHasFailed(false);
    try {
      await Promise.all(own.map(async (task) => readApiJson(await api.chromeTasks.stop(task.id))));
    } catch {
      setHasFailed(true);
    } finally {
      setIsStopping(false);
      void load();
    }
  };

  return (
    <div className="chat-content-width mx-auto px-2 sm:px-4">
      <div
        role="status"
        className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground"
      >
        <span>{t(hasFailed ? 'chromeTask.stopFailed' : 'chromeTask.running')}</span>
        <button
          type="button"
          className="shrink-0 rounded-md px-2 py-1 font-medium hover:bg-accent disabled:opacity-50 max-md:min-h-11 max-md:px-3"
          disabled={isStopping}
          onClick={() => void stop()}
        >
          {t('chromeTask.stop')}
        </button>
      </div>
    </div>
  );
}
