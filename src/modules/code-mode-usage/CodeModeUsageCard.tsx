import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';

type TokenCounts = { input: number; output: number; cacheRead: number; cacheWrite: number };

type CodeModeUsageSummary = {
  days: number;
  codeMode: { sessions: number; tokens: TokenCounts; classicEstimate: number };
  classic: { sessions: number; tokens: TokenCounts };
};

type Part = { key: keyof TokenCounts | 'extra'; value: number };

// Categorical slots 1–4 of the validated chart palette, light and dark; the extra part is hatched gray, as something that did not happen.
const PART_STYLES: Record<Part['key'], string> = {
  cacheRead: 'bg-[#257de0] dark:bg-[#338ced]',
  cacheWrite: 'bg-[#f47230] dark:bg-[#e76624]',
  output: 'bg-[#00b894] dark:bg-[#00a888]',
  input: 'bg-[#f2a600] dark:bg-[#d28e05]',
  extra: 'bg-[repeating-linear-gradient(45deg,#c2c2c2_0_2px,#ebebeb_2px_6px)] dark:bg-[repeating-linear-gradient(45deg,#5a5a5a_0_2px,#2c2c2c_2px_6px)]',
};
const PART_ORDER: (keyof TokenCounts)[] = ['cacheRead', 'cacheWrite', 'output', 'input'];
// A part thinner than this would be only its 2px gap.
const VISIBLE_SHARE = 0.002;

const sum = (counts: TokenCounts) => counts.input + counts.output + counts.cacheRead + counts.cacheWrite;

/** Used by the plugins module above the Claude usage plugin: how many tokens Code Mode took, and would have taken without it. */
export function CodeModeUsageCard() {
  const { t, i18n } = useTranslation('common');
  // What the server counted; null until it answers.
  const [summary, setSummary] = useState<CodeModeUsageSummary | null>(null);
  // Whether the request failed: the box then says so in one line and the plugin below stays usable.
  const [hasFailed, setHasFailed] = useState(false);
  // The part of the chart pointed at or tapped, whose exact number shows under the chart.
  const [pointed, setPointed] = useState<{ bar: 'actual' | 'estimate'; part: Part } | null>(null);
  // Whether the explanation of the estimate is open.
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  useEffect(() => {
    let isActive = true;
    void (async () => {
      try {
        const response = await api.codeModeUsage();
        if (!response.ok) throw new Error(String(response.status));
        const body = await response.json() as { data?: CodeModeUsageSummary };
        if (!body.data) throw new Error('no data');
        if (isActive) setSummary(body.data);
      } catch {
        if (isActive) setHasFailed(true);
      }
    })();
    return () => { isActive = false; };
  }, []);

  const language = i18n.language || 'en';
  const compact = (value: number) => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const exact = (value: number) => new Intl.NumberFormat(language).format(value);
  const percent = (value: number, signed = false) => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0, ...(signed ? { signDisplay: 'exceptZero' as const } : {}) }).format(value);

  if (hasFailed) {
    return <p className="px-4 pt-3 text-xs text-muted-foreground">{t('codeModeUsage.error')}</p>;
  }
  if (!summary) {
    return (
      <section className="m-3 rounded-lg border border-border bg-card p-4" aria-busy="true">
        <p className="text-xs text-muted-foreground">{t('codeModeUsage.loading')}</p>
        <div className="mt-3 h-16 animate-pulse rounded bg-muted" />
      </section>
    );
  }

  const { codeMode, classic, days } = summary;
  const actual = sum(codeMode.tokens);
  const estimate = Math.max(codeMode.classicEstimate, actual);
  const hasChart = codeMode.sessions > 0 && estimate > 0;
  const saving = hasChart ? (actual - estimate) / estimate : 0;
  const actualParts: Part[] = PART_ORDER.map((key) => ({ key, value: codeMode.tokens[key] }));
  const extra: Part = { key: 'extra', value: estimate - actual };

  const bar = (name: 'actual' | 'estimate', parts: Part[], total: number) => (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-foreground">{t(`codeModeUsage.${name === 'actual' ? 'chartActual' : 'chartClassic'}`)}</span>
        <span className="tabular-nums text-muted-foreground">{name === 'estimate' ? '~' : ''}{compact(total)}</span>
      </div>
      <div className="h-6 w-full">
        <div data-testid="usage-bar" className="flex h-6 gap-[2px] overflow-hidden rounded-r-[4px]" style={{ width: `${Number(((total / estimate) * 100).toFixed(1))}%` }}>
          {parts.filter((part) => part.value / estimate >= VISIBLE_SHARE).map((part) => (
            <button
              key={part.key}
              type="button"
              aria-label={`${t(`codeModeUsage.parts.${part.key}`)}: ${exact(part.value)}`}
              className={`h-full min-w-0 ${PART_STYLES[part.key]}`}
              style={{ flexGrow: part.value, flexBasis: 0 }}
              onMouseEnter={() => setPointed({ bar: name, part })}
              onMouseLeave={() => setPointed(null)}
              onFocus={() => setPointed({ bar: name, part })}
              onBlur={() => setPointed(null)}
              onClick={() => setPointed({ bar: name, part })}
            />
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <section className="m-3 rounded-lg border border-border bg-card p-4 text-sm">
      <h2 className="text-sm font-medium text-foreground">{t('codeModeUsage.title', { days })}</h2>

      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-xs text-muted-foreground">{t('codeModeUsage.codeMode')} · {t('codeModeUsage.sessions', { count: codeMode.sessions })}</p>
          <p data-testid="code-mode-total" className="text-2xl font-semibold text-foreground">{compact(actual)} <span className="text-sm font-normal text-muted-foreground">{t('codeModeUsage.tokens')}</span></p>
          {hasChart ? (
            <>
              <p data-testid="code-mode-estimate" className="text-xs text-muted-foreground">
                {t('codeModeUsage.inClassic')} ~{compact(estimate)}{' '}
                <button type="button" className="underline decoration-dotted underline-offset-2" aria-expanded={isHelpOpen} onClick={() => setIsHelpOpen((isOpen) => !isOpen)}>
                  ({t('codeModeUsage.estimate')})
                </button>
              </p>
              {isHelpOpen && <p className="mt-2 rounded bg-muted p-2 text-xs text-muted-foreground">{t('codeModeUsage.estimateHelp')}</p>}
              <p className="mt-1 text-foreground"><span className="text-lg font-semibold">{percent(saving, true)}</span> <span className="text-xs text-muted-foreground">{t('codeModeUsage.saving')}</span></p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">{t('codeModeUsage.empty', { days })}</p>
          )}
        </div>
        <div>
          <p className="text-xs text-muted-foreground">{t('codeModeUsage.classic')} · {t('codeModeUsage.sessions', { count: classic.sessions })}</p>
          <p data-testid="classic-total" className="text-2xl font-semibold text-foreground">{compact(sum(classic.tokens))} <span className="text-sm font-normal text-muted-foreground">{t('codeModeUsage.tokens')}</span></p>
        </div>
      </div>

      {hasChart && (
        <div className="mt-4 space-y-3">
          {bar('actual', actualParts, actual)}
          {bar('estimate', [...actualParts, extra], estimate)}
          <p className="min-h-4 text-xs text-foreground" aria-live="polite">
            {pointed && t('codeModeUsage.pointed', {
              part: t(`codeModeUsage.parts.${pointed.part.key}`),
              value: exact(pointed.part.value),
              share: percent(pointed.part.value / (pointed.bar === 'actual' ? actual : estimate)),
            })}
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {[...actualParts, extra].map((part) => (
              <li key={part.key} className="flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${PART_STYLES[part.key]}`} aria-hidden="true" />
                <span>{t(`codeModeUsage.parts.${part.key}`)}</span>
                <span className="tabular-nums text-foreground">{compact(part.value)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
