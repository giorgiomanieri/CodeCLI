import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BellRingIcon } from 'lucide-react';

import { api, readApiErrorMessage } from '@/shared/api';

// "Not now" lasts for this browser session only.
const DISMISSED_KEY = 'codecli.terminalHooksPrompt.dismissed';
const LEGACY_DISMISSED_KEY = 'cloudcli.terminalHooksPrompt.dismissed';

const readDismissed = (): boolean => {
  try {
    return (sessionStorage.getItem(DISMISSED_KEY) ?? sessionStorage.getItem(LEGACY_DISMISSED_KEY)) === '1';
  } catch {
    return false;
  }
};

/**
 * Rendered by WorkspaceMain under the header in split view: offers to install
 * the Claude Code hooks that bring the terminal's permission prompts and
 * alerts into the chat, while they are not installed and the person has not
 * answered "Not now" in this browser session.
 */
export default function TerminalHooksPrompt() {
  const { t } = useTranslation('common');
  const [dismissed, setDismissed] = useState(readDismissed);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [isInstalling, setIsInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dismissed) return undefined;
    let cancelled = false;
    api.claudeHooks.status()
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { installed?: unknown } | null) => {
        // An unknown status (no server route, error) offers nothing.
        if (!cancelled) setInstalled(body ? body.installed === true : true);
      })
      .catch(() => {
        if (!cancelled) setInstalled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [dismissed]);

  if (dismissed || installed !== false) {
    return null;
  }

  const install = async () => {
    setIsInstalling(true);
    setError(null);
    try {
      const response = await api.claudeHooks.install();
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setError(readApiErrorMessage(body) ?? String(response.status));
        return;
      }
      setInstalled((body as { installed?: unknown } | null)?.installed !== false);
    } catch (installError) {
      setError(installError instanceof Error ? installError.message : String(installError));
    } finally {
      setIsInstalling(false);
    }
  };

  const notNow = () => {
    try {
      sessionStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      // Storage unavailable: the prompt is dismissed for this mount only.
    }
    setDismissed(true);
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-sm">
      <BellRingIcon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 text-foreground">{t('terminalHooks.prompt')}</span>
      {error && (
        <span className="text-xs text-destructive">{t('terminalHooks.installFailed', { error })}</span>
      )}
      <button
        type="button"
        onClick={() => { void install(); }}
        disabled={isInstalling}
        className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60"
      >
        {t('terminalHooks.enable')}
      </button>
      <button
        type="button"
        onClick={notNow}
        className="rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        {t('terminalHooks.notNow')}
      </button>
    </div>
  );
}
