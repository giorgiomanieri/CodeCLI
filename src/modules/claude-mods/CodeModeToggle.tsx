import { CodeXml } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { api, readApiErrorMessage } from '@/shared/api';

async function readEnabled(request: Promise<Response>): Promise<{ enabled: boolean; isWaiting: boolean } | { error: string | null }> {
  try {
    const response = await request;
    const body = await response.json().catch(() => null) as { data?: { enabled?: boolean; isWaiting?: boolean } } | null;
    const enabled = body?.data?.enabled;
    return response.ok && typeof enabled === 'boolean' ? { enabled, isWaiting: body?.data?.isWaiting === true } : { error: readApiErrorMessage(body) ?? null };
  } catch {
    return { error: null };
  }
}

/** Rendered by ChatInterface before a Claude session starts, by ChatComposer in an open one (`sessionId`: a small switch for that session alone) and by the Mods tab: whether the next sessions start in Code Mode. Every change asks for confirmation. */
export default function CodeModeToggle({ sessionId }: { sessionId?: string }) {
  const { t } = useTranslation('common');
  // Null until the server says how the next session would start; nothing is shown meanwhile.
  const [enabled, setEnabled] = useState<boolean | null>(null);
  // What saving failed with, as text to show.
  const [error, setError] = useState<string | null>(null);
  // The change waiting for the user's confirmation; null when none was asked for.
  const [asked, setAsked] = useState<boolean | null>(null);
  // Where the small switch's window opens: above the switch, in distances from the screen's corner.
  const [anchor, setAnchor] = useState({ right: 8, bottom: 8 });
  // True while a change is being saved.
  const [isSaving, setIsSaving] = useState(false);
  // True once this session was turned off here: until its terminal restarts that can still be taken back.
  const [isTurnedOff, setIsTurnedOff] = useState(false);
  // True when the session was at work as it was turned off: the change comes once Claude is done.
  const [isWaiting, setIsWaiting] = useState(false);
  // True for a while after clicking a switch that cannot be turned on.
  const [isRefused, setIsRefused] = useState(false);
  // True for a while after a change: the running session keeps the mode it was started in.
  const [isChanged, setIsChanged] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    void readEnabled(api.claudeMods.codeMode(sessionId)).then((result) => {
      if (isCurrent && 'enabled' in result) setEnabled(result.enabled);
    });
    return () => { isCurrent = false; };
  }, [sessionId]);

  useEffect(() => {
    if (!isChanged) return;
    const timer = setTimeout(() => setIsChanged(false), 6000);
    return () => clearTimeout(timer);
  }, [isChanged, enabled]);

  useEffect(() => {
    if (!isRefused) return;
    const timer = setTimeout(() => setIsRefused(false), 8000);
    return () => clearTimeout(timer);
  }, [isRefused]);

  if (enabled === null) return null;

  const change = async (next: boolean) => {
    setAsked(null);
    setIsSaving(true);
    setError(null);
    const result = await readEnabled(api.claudeMods.setCodeMode(next, sessionId));
    if ('enabled' in result) {
      setEnabled(result.enabled);
      setIsChanged(true);
      setIsTurnedOff(!result.enabled);
      setIsWaiting(result.isWaiting);
    } else setError(result.error ?? t('codeMode.saveError'));
    setIsSaving(false);
  };

  const ask = () => {
    setError(null);
    setIsChanged(false);
    // Claude Code gives a session its tools for good: one that does not use Code Mode never starts to,
    // not even when it is resumed (measured with 2.1.347). Only turning it off is possible.
    if (sessionId && !enabled && !isTurnedOff) {
      setIsRefused(!isRefused);
      return;
    }
    setAsked(asked === null ? !enabled : null);
  };
  const confirmation = asked !== null && (
    <div role="alertdialog" aria-label={t('codeMode.title')}>
      <p className="mb-1 text-base font-semibold text-foreground">{t('codeMode.title')}</p>
      <p className="leading-relaxed text-foreground">{t(asked ? 'codeMode.confirmOn' : sessionId ? 'codeMode.sessionConfirmOff' : 'codeMode.confirmOff')}</p>
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={() => setAsked(null)} className="min-h-10 rounded-lg border border-border px-4 text-foreground hover:bg-muted">
          {t('codeMode.cancel')}
        </button>
        <button
          type="button"
          onClick={() => void change(asked)}
          className="min-h-10 rounded-lg bg-primary px-4 font-medium text-primary-foreground hover:bg-primary/90"
        >
          {t('codeMode.confirm')}
        </button>
      </div>
    </div>
  );

  if (sessionId) {
    return (
      <span className="relative inline-flex">
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t('codeMode.title')}
          title={`${t(enabled ? 'codeMode.on' : 'codeMode.off')}. ${t('codeMode.sessionDescription')}`}
          disabled={isSaving}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setAnchor({
              // Kept on the screen also on a phone, where the switch may sit at the left.
              right: Math.max(8, Math.min(window.innerWidth - box.right, window.innerWidth - 424)),
              bottom: window.innerHeight - box.top + 8,
            });
            ask();
          }}
          className="inline-flex h-8 items-center gap-1 rounded-lg px-1 disabled:opacity-50"
        >
          <CodeXml className={`h-3.5 w-3.5 ${enabled ? 'text-primary' : 'text-muted-foreground'}`} aria-hidden />
          <span aria-hidden className={`flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${enabled ? 'bg-primary' : 'bg-muted-foreground/30'}`}>
            <span className={`h-3 w-3 rounded-full bg-white transition-transform ${enabled ? 'translate-x-3' : ''}`} />
          </span>
        </button>
        {(confirmation || error || isChanged || isRefused) && createPortal(
          // Outside the composer, which cuts off whatever sticks out of it.
          <>
            {confirmation && <div className="fixed inset-0 z-[90]" aria-hidden onClick={() => setAsked(null)} />}
            <div
              style={anchor}
              className={`fixed ${confirmation ? 'z-[91]' : 'z-30 max-md:z-[91]'} w-[26rem] max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-card p-4 text-sm shadow-2xl`}
            >
              {confirmation || (
                <p role={error ? 'alert' : 'status'} className={error ? 'text-red-500' : 'text-muted-foreground'}>
                  {error ?? t(isRefused ? 'codeMode.sessionCannotTurnOn' : enabled ? 'codeMode.changedOn' : isWaiting ? 'codeMode.changedOffWhenDone' : 'codeMode.changedOff')}
                </p>
              )}
            </div>
          </>,
          document.body,
        )}
      </span>
    );
  }

  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2">
      <label className="flex cursor-pointer items-center justify-between gap-4">
        <span className="min-w-0">
          <span className="block text-sm font-medium text-foreground">{t('codeMode.title')}</span>
          <span className="block text-xs text-muted-foreground">{t('codeMode.description')}</span>
        </span>
        <span className="relative inline-flex shrink-0 items-center">
          <input
            type="checkbox"
            role="switch"
            className="peer sr-only"
            checked={enabled}
            disabled={isSaving}
            aria-label={t('codeMode.title')}
            onChange={ask}
          />
          <span
            aria-hidden
            className="h-5 w-9 rounded-full bg-muted-foreground/30 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-disabled:opacity-50"
          />
        </span>
      </label>
      {confirmation && <div className="mt-3 border-t border-border pt-3 text-sm">{confirmation}</div>}
      {error && <p role="alert" className="mt-1 text-xs text-red-500">{error}</p>}
    </div>
  );
}
