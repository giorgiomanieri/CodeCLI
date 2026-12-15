import { useCallback, useEffect, useRef, useState } from 'react';

import { api, readApiErrorMessage } from '@/shared/api';
import { i18n } from '@/modules/i18n';

type HooksResult = { installed: boolean } | { error: string };

// Reads {installed} from a hooks response, or the server's error message when the request failed.
async function readResult(response: Response): Promise<HooksResult> {
  const body: unknown = await response.json().catch(() => null);
  if (response.ok && body && typeof (body as { installed?: unknown }).installed === 'boolean') {
    return { installed: (body as { installed: boolean }).installed };
  }
  return { error: readApiErrorMessage(body) ?? i18n.t('common:messages.requestFailed', { status: response.status }) };
}

/**
 * Tracks whether the CodeCLI hooks are installed in Claude Code's settings.json
 * and installs or removes them. `busy` is true while loading or while a request runs.
 */
export function useClaudeTerminalHooks() {
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const run = useCallback(async (request: () => Promise<Response>) => {
    try {
      const result = await readResult(await request());
      if (!mounted.current) return;
      if ('error' in result) setError(result.error);
      else setInstalled(result.installed);
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  const setEnabled = useCallback(
    (enabled: boolean) => {
      setBusy(true);
      setError(null);
      return run(() => (enabled ? api.claudeHooks.install() : api.claudeHooks.uninstall()));
    },
    [run],
  );

  // Initial load: `busy` already starts true, so no state is set before the request.
  useEffect(() => {
    mounted.current = true;
    void run(() => api.claudeHooks.status());
    return () => {
      mounted.current = false;
    };
  }, [run]);

  return { installed, busy, error, setEnabled };
}
