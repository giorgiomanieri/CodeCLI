import { Loader2, Scale } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api, readApiErrorMessage } from '@/shared/api';
import { formatTokenCount, translateServerText } from '@/shared/utils';
import type { CodeModeComparison as Comparison, CodeModeMeasure } from '@/shared/types';

const POLL_MS = 2000;
const MODELS = ['', 'fable', 'opus', 'sonnet', 'haiku'];
const FIELD = 'w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60';

type ValueKind = 'tokens' | 'count' | 'cost' | 'time';

type CodeModeComparisonProps = {
  /** The open project, whose copies a new task runs on. */
  project: { projectId: string; displayName: string } | null;
};

const totalTokens = (side: CodeModeMeasure) => side.inputTokens + side.outputTokens + side.cacheReadTokens + side.cacheWriteTokens;

/** A wait shorter than this is ordinary work. */
const LONG_WAIT_MS = 30_000;
/** A difference in cost under this share is within what two runs of the same task differ by. */
const EVEN_PERCENT = 20;
/** A percentage over fewer tokens than these says nothing: 8 tokens that become 400 are +4900%. */
const MIN_COMPARED_TOKENS = 1000;

const changeOf = (first: number | null, second: number | null) => (first && second !== null ? Math.round(((second - first) / first) * 100) : null);

/** The numbers compared, less being better for each; the ones that matter first. */
const ROWS: Array<{ key: string; value: (side: CodeModeMeasure) => number | null; kind: ValueKind }> = [
  { key: 'cost', value: (side) => side.costUsd, kind: 'cost' },
  { key: 'duration', value: (side) => side.durationMs, kind: 'time' },
  { key: 'total', value: totalTokens, kind: 'tokens' },
  { key: 'input', value: (side) => side.inputTokens, kind: 'tokens' },
  { key: 'output', value: (side) => side.outputTokens, kind: 'tokens' },
  { key: 'cacheRead', value: (side) => side.cacheReadTokens, kind: 'tokens' },
  { key: 'cacheWrite', value: (side) => side.cacheWriteTokens, kind: 'tokens' },
  { key: 'steps', value: (side) => side.steps, kind: 'count' },
];

function formatValue(value: number | null, kind: ValueKind, language: string): string {
  if (value === null) return '—';
  if (kind === 'cost') return `$${value.toLocaleString(language, { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
  if (kind === 'tokens') return formatTokenCount(value, language);
  if (kind === 'count') return value.toLocaleString(language);
  const seconds = Math.round(value / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** Why the two runs cannot be compared, or which of the two was better. */
function readVerdict(sides: [CodeModeMeasure, CodeModeMeasure]): { key: string; tone: 'good' | 'bad' | 'neutral' | 'invalid'; percent?: number } {
  if (sides.some((side) => side.error)) return { key: 'sideFailed', tone: 'invalid' };
  if (sides.some((side) => side.deniedCalls > 0)) return { key: 'denied', tone: 'invalid' };
  if ((sides[0].files.length === 0) !== (sides[1].files.length === 0)) return { key: 'differentWork', tone: 'invalid' };
  const change = changeOf(sides[0].costUsd, sides[1].costUsd);
  if (change === null) return { key: 'noCost', tone: 'neutral' };
  if (Math.abs(change) < EVEN_PERCENT) return { key: 'even', tone: 'neutral', percent: Math.abs(change) };
  return change < 0 ? { key: 'cheaper', tone: 'good', percent: -change } : { key: 'dearer', tone: 'bad', percent: change };
}

const VERDICT_TONES = {
  good: 'border-emerald-500/40 bg-emerald-500/10',
  bad: 'border-amber-500/40 bg-amber-500/10',
  neutral: 'border-border bg-muted/40',
  invalid: 'border-red-500/40 bg-red-500/10',
};

/** Rendered by ClaudeModsPanel: what a task costs with and without Code Mode. */
export default function CodeModeComparison({ project }: CodeModeComparisonProps) {
  const { t, i18n } = useTranslation('common');
  const [task, setTask] = useState('');
  // A model alias; empty for the one Claude Code is set to.
  const [model, setModel] = useState('');
  // The server's last comparison: it goes on while this tab is closed.
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True while a start or a stop is being sent.
  const [sending, setSending] = useState(false);

  const request = useCallback(async (call: () => Promise<Response>) => {
    try {
      const response = await call();
      const body = await response.json().catch(() => null) as { data?: { comparison?: Comparison | null }; error?: { code?: string } } | null;
      if (!response.ok) {
        const message = readApiErrorMessage(body) ?? t('codeModeComparison.error');
        setError(body?.error?.code ? t(`codeModeComparison.errors.${body.error.code}`, { defaultValue: message }) : message);
        return;
      }
      setError(null);
      setComparison(body?.data?.comparison ?? null);
    } catch {
      setError(t('codeModeComparison.error'));
    }
  }, [t]);

  useEffect(() => {
    // Nothing was asked for yet, so a failure here is not worth a message.
    void (async () => {
      const response = await api.claudeMods.comparison().catch(() => null);
      const body = await response?.json().catch(() => null) as { data?: { comparison?: Comparison | null } } | null;
      // Kept if one was started in the meantime.
      if (response?.ok) setComparison((current) => current ?? body?.data?.comparison ?? null);
    })();
  }, []);

  const running = comparison?.status === 'running';
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => void request(() => api.claudeMods.comparison()), POLL_MS);
    return () => clearInterval(timer);
  }, [running, request]);

  const send = async (call: () => Promise<Response>) => {
    setSending(true);
    await request(call);
    setSending(false);
  };
  const start = () => send(() => api.claudeMods.startComparison({ projectId: project?.projectId, task, model }));

  const canStart = !sending && !running && Boolean(project && task.trim());
  const sides = comparison?.status === 'done' && comparison.sides[0] && comparison.sides[1]
    ? comparison.sides as [CodeModeMeasure, CodeModeMeasure]
    : null;
  const verdict = sides ? readVerdict(sides) : null;
  const copy = comparison?.status === 'running' || sides ? comparison?.copy : null;
  const sideTitle = (index: number) => t(index === 0 ? 'codeModeComparison.without' : 'codeModeComparison.with');

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-label={t('codeModeComparison.title')}>
      <div>
        <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Scale className="h-4 w-4" aria-hidden />
          {t('codeModeComparison.title')}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">{t('codeModeComparison.description')}</p>
      </div>

      <textarea
        rows={3}
        value={task}
        disabled={running}
        onChange={(event) => setTask(event.target.value)}
        aria-label={t('codeModeComparison.task')}
        placeholder={t('codeModeComparison.task')}
        className={FIELD}
      />
      <select value={model} disabled={running} onChange={(event) => setModel(event.target.value)} aria-label={t('codeModeComparison.model')} className={FIELD}>
        {MODELS.map((name) => (
          <option key={name} value={name}>
            {name ? name[0].toUpperCase() + name.slice(1) : t('codeModeComparison.defaultModel')}
          </option>
        ))}
      </select>
      <p className="text-xs text-muted-foreground">
        {project ? t('codeModeComparison.taskNote', { project: project.displayName }) : t('codeModeComparison.noProject')}
      </p>

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={!canStart}
          onClick={() => void start()}
          className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {t('codeModeComparison.start')}
        </button>
        {running && (
          <>
            <button
              type="button"
              disabled={sending}
              onClick={() => void send(() => api.claudeMods.cancelComparison())}
              className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted disabled:opacity-50"
            >
              {t('codeModeComparison.stop')}
            </button>
            <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              {comparison.copy === null ? t('codeModeComparison.copying') : t('codeModeComparison.running', { done: comparison.sides.filter(Boolean).length })}
            </span>
          </>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      {copy?.files === 0 && <p role="alert" className="text-sm text-amber-600 dark:text-amber-400">{t('codeModeComparison.emptyFolder')}</p>}
      {copy && copy.leftOut > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('codeModeComparison.leftOut', { count: copy.leftOut, size: (copy.leftOutBytes / 1e9).toLocaleString(i18n.language, { maximumFractionDigits: 1 }) })}
        </p>
      )}
      {comparison?.status === 'cancelled' && <p className="text-sm text-muted-foreground">{t('codeModeComparison.cancelled')}</p>}
      {comparison?.status === 'failed' && (
        <p role="alert" className="whitespace-pre-wrap text-sm text-red-500">{t('codeModeComparison.failed', { message: translateServerText(comparison.error ?? '') })}</p>
      )}

      {sides?.map((side, index) => side.error && (
        <p key={index} role="alert" className="whitespace-pre-wrap text-sm text-red-500">
          {t('codeModeComparison.sideFailed', { side: sideTitle(index), message: translateServerText(side.error) })}
        </p>
      ))}

      {sides && !sides.every((side) => side.error) && (
        <div className="space-y-3">
          {verdict && (
            <div role="status" className={`rounded-md border p-3 text-sm text-foreground ${VERDICT_TONES[verdict.tone]}`}>
              <p className="font-medium">{t(`codeModeComparison.verdict.${verdict.key}`, { percent: verdict.percent })}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(verdict.tone === 'invalid' ? 'codeModeComparison.verdict.repeat' : 'codeModeComparison.verdict.check')}
              </p>
            </div>
          )}
          {comparison?.task && <p className="line-clamp-3 text-sm text-muted-foreground">{comparison.task}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th />
                  {[0, 1].map((index) => <th key={index} className="max-w-48 truncate px-2 py-2 text-right font-medium">{sideTitle(index)}</th>)}
                  <th className="py-2 pl-2 text-right font-medium">{t('codeModeComparison.difference')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {ROWS.map(({ key, value, kind }) => {
                  const [first, second] = sides.map(value);
                  const change = kind === 'tokens' && (first ?? 0) < MIN_COMPARED_TOKENS ? null : changeOf(first, second);
                  return (
                    <tr key={key} className={key === 'cost' ? 'font-medium text-foreground' : 'text-foreground'}>
                      <th scope="row" className="py-1.5 pr-2 text-left font-normal text-muted-foreground">{t(`codeModeComparison.rows.${key}`)}</th>
                      {[first, second].map((number, index) => <td key={index} className="px-2 py-1.5 text-right" title={number?.toLocaleString(i18n.language)}>{formatValue(number, kind, i18n.language)}</td>)}
                      <td className={`py-1.5 pl-2 text-right ${!change ? 'text-muted-foreground' : change < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                        {change === null ? '—' : `${change > 0 ? '+' : ''}${change}%`}
                      </td>
                    </tr>
                  );
                })}
                <tr className="text-foreground">
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal text-muted-foreground">{t('codeModeComparison.rows.models')}</th>
                  {sides.map((side, index) => <td key={index} className="px-2 py-1.5 text-right text-xs">{side.models.join(', ') || '—'}</td>)}
                  <td />
                </tr>
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {sides.map((side, index) => (
              <div key={index} className="min-w-0 space-y-2 rounded-md border border-border p-3 text-xs text-foreground">
                <p className="font-medium">{sideTitle(index)}</p>
                {side.longestWait && side.longestWait.ms >= LONG_WAIT_MS && (
                  <p className="text-amber-600 dark:text-amber-400">
                    {t(side.longestWait.tools.length ? 'codeModeComparison.waitTool' : 'codeModeComparison.waitAnswer', {
                      time: formatValue(side.longestWait.ms, 'time', i18n.language), tools: side.longestWait.tools.join(', '),
                    })}
                  </p>
                )}
                {side.deniedCalls > 0 && <p className="text-amber-600 dark:text-amber-400">{t('codeModeComparison.denied', { count: side.deniedCalls })}</p>}
                <ul className="space-y-0.5">
                  {side.files.length ? side.files.map((file) => (
                    <li key={file.path} className="flex justify-between gap-2">
                      <span className="truncate" title={file.path}>{file.path}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{file.added === null ? '±' : `+${file.added} −${file.removed}`}</span>
                    </li>
                  )) : <li className="text-muted-foreground">{t('codeModeComparison.noFiles')}</li>}
                </ul>
                {side.answer && <p className="max-h-48 overflow-y-auto whitespace-pre-wrap border-t border-border pt-2 text-muted-foreground">{side.answer}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
