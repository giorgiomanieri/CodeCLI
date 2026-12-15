import { Loader2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import CodeModeComparison from '@/modules/claude-mods/CodeModeComparison';
import CodeModeToggle from '@/modules/claude-mods/CodeModeToggle';
import { api, readApiErrorMessage } from '@/shared/api';
import type { ClaudeMod } from '@/shared/types';

/** Rendered by WorkspaceMain as the Mods tab: the mods installed in Claude Code, each with its switch. */
export default function ClaudeModsPanel({ project = null }: { project?: { projectId: string; displayName: string } | null }) {
  const { t } = useTranslation('common');
  // Null until the first answer, so an empty list is told apart from one still loading.
  const [mods, setMods] = useState<ClaudeMod[] | null>(null);
  // What the last request failed with, as text to show.
  const [error, setError] = useState<string | null>(null);
  // The mod being switched, or 'list' while the list loads: one command at a time runs on the server.
  const [pending, setPending] = useState<string | null>('list');
  // Shown once there are enough mods to search.
  const [filter, setFilter] = useState('');

  const run = useCallback(async (key: string, request: () => Promise<Response>) => {
    setPending(key);
    setError(null);
    try {
      const response = await request();
      const body = await response.json().catch(() => null) as { data?: { mods?: ClaudeMod[] } } | null;
      if (response.ok && Array.isArray(body?.data?.mods)) setMods(body.data.mods);
      else setError(readApiErrorMessage(body) ?? t('claudeMods.loadError'));
    } catch {
      setError(t('claudeMods.loadError'));
    } finally {
      setPending(null);
    }
  }, [t]);

  useEffect(() => {
    void run('list', () => api.claudeMods.list());
  }, [run]);

  const query = filter.trim().toLowerCase();
  const shown = (mods ?? []).filter((mod) =>
    !query || `${mod.id} ${mod.name} ${mod.description ?? ''}`.toLowerCase().includes(query));

  return (
    <section className="h-full overflow-y-auto" aria-label={t('claudeMods.title')}>
      <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground">{t('claudeMods.title')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t('claudeMods.description')}</p>
          </div>
          <button
            type="button"
            aria-label={t('claudeMods.refresh')}
            title={t('claudeMods.refresh')}
            disabled={pending !== null}
            onClick={() => void run('list', () => api.claudeMods.list())}
            className="shrink-0 rounded-md border border-border p-2 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${pending === 'list' ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <CodeModeToggle />
        <CodeModeComparison project={project} />

        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
        {mods === null && pending === 'list' && (
          <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('claudeMods.loading')}
          </p>
        )}
        {mods?.length === 0 && <p className="py-8 text-sm text-muted-foreground">{t('claudeMods.empty')}</p>}
        {mods && mods.length > 8 && (
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t('claudeMods.filter')}
            aria-label={t('claudeMods.filter')}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        )}

        {shown.length > 0 && (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {shown.map((mod) => (
              <li key={mod.id} className="flex items-start justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">
                    {mod.name}
                    {mod.version && <span className="ml-2 text-xs font-normal text-muted-foreground">{mod.version}</span>}
                  </p>
                  {mod.description && <p className="mt-1 text-sm text-muted-foreground">{mod.description}</p>}
                  <p className="mt-1 truncate text-xs text-muted-foreground/70">{mod.id}</p>
                </div>
                <label className="relative mt-0.5 inline-flex shrink-0 cursor-pointer items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    className="peer sr-only"
                    aria-label={t('claudeMods.toggle', { name: mod.name })}
                    checked={pending === mod.id ? !mod.enabled : mod.enabled}
                    disabled={pending !== null}
                    onChange={(event) => {
                      const enabled = event.target.checked;
                      void run(mod.id, () => api.claudeMods.setEnabled(mod.id, enabled));
                    }}
                  />
                  <span className="h-5 w-9 rounded-full bg-muted transition-colors after:absolute after:left-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform after:content-[''] peer-checked:bg-emerald-500 peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-disabled:opacity-60" />
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
