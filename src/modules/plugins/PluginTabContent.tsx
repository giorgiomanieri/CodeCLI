import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/context/ThemeContext';
import { api } from '@/shared/api';
import { PROVIDER_ACCOUNTS_CHANGED_EVENT } from '@/shared/constants';
import { i18n } from '@/modules/i18n';
import { CodeModeUsageCard } from '@/modules/code-mode-usage';
import { usePlugins } from '@/modules/plugins/context/PluginsContext';
import { usePluginProjectActions, usePluginSessionActions } from '@/modules/plugins/usePluginProjectActions';
import type { Project, ProjectSession } from '@/shared/types';

/** The Claude usage plugin, which gets CodeCLI's own box on Code Mode below it. */
const CLAUDE_USAGE_PLUGIN = 'claude-usage';

/** Plugins that show the limits of the account in use: they load again when it changes. The others would lose what they show. */
const ACCOUNT_USAGE_PLUGINS = new Set(['claude-usage', 'codex-usage']);

type PluginTabContentProps = {
  pluginName: string;
  selectedProject: Project | null;
  selectedSession: ProjectSession | null;
};

type PluginContext = {
  theme: 'dark' | 'light';
  // Plugin contract historically used `name` for the project identifier; we
  // keep that key and populate it from the DB `projectId` so external plugins
  // continue to receive a stable opaque id.
  project: { name: string; path: string } | null;
  session: { id: string; title: string } | null;
};

function buildContext(
  isDarkMode: boolean,
  selectedProject: Project | null,
  selectedSession: ProjectSession | null,
): PluginContext {
  return {
    theme: isDarkMode ? 'dark' : 'light',
    project: selectedProject
      ? {
        name: selectedProject.projectId,
        path: selectedProject.fullPath || selectedProject.path || '',
      }
      : null,
    session: selectedSession
      ? {
        id: selectedSession.id,
        title: selectedSession.title || selectedSession.name || selectedSession.id,
      }
      : null,
  };
}

/** Rendered by the project-workspace module to host a plugin's own UI inside its workspace tab. */
export default function PluginTabContent({
  pluginName,
  selectedProject,
  selectedSession,
}: PluginTabContentProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Grows with every change of account, to load a usage plugin again at once instead of at its next poll.
  const [accountChanges, setAccountChanges] = useState(0);
  const { isDarkMode } = useTheme();
  const { plugins } = usePlugins();

  // Stable refs so effects don't need context values in their dep arrays
  const contextRef = useRef<PluginContext>(buildContext(isDarkMode, selectedProject, selectedSession));
  const contextCallbacksRef = useRef<Set<(ctx: PluginContext) => void>>(new Set());

  const moduleRef = useRef<any>(null);

  const plugin = plugins.find(p => p.name === pluginName);
  const projectActions = usePluginProjectActions();
  const projectActionsRef = useRef(projectActions);
  projectActionsRef.current = projectActions;
  const sessionActions = usePluginSessionActions();
  const sessionActionsRef = useRef(sessionActions);
  sessionActionsRef.current = sessionActions;

  useEffect(() => {
    if (!ACCOUNT_USAGE_PLUGINS.has(pluginName)) return undefined;
    const reload = () => setAccountChanges((count) => count + 1);
    window.addEventListener(PROVIDER_ACCOUNTS_CHANGED_EVENT, reload);
    return () => window.removeEventListener(PROVIDER_ACCOUNTS_CHANGED_EVENT, reload);
  }, [pluginName]);

  // Keep contextRef current and notify the mounted plugin on every context change
  useEffect(() => {
    const ctx = buildContext(isDarkMode, selectedProject, selectedSession);
    contextRef.current = ctx;

    for (const cb of contextCallbacksRef.current) {
      try { cb(ctx); } catch { /* plugin error — ignore */ }
    }
  }, [isDarkMode, selectedProject, selectedSession]);

  useEffect(() => {
    // Drop any previous plugin's error before this load attempt starts, so a
    // stale overlay never covers a different (or successfully loaded) plugin.
    setLoadError(null);
    if (!containerRef.current || !plugin?.enabled) return;

    let active = true;
    const container = containerRef.current;
    const entryFile = plugin?.entry ?? 'index.js';
    const contextCallbacks = contextCallbacksRef.current;

    (async () => {
      try {
        // Fetch the plugin JS with auth headers (Cloudflare Worker requires auth on all routes).
        // Then import it via a Blob URL so the browser never makes an unauthenticated request.
        const res = await api.plugins.asset(pluginName, entryFile);
        if (!res.ok) throw new Error(i18n.t('common:misc.pluginFetchFailed', { status: res.status }));
        const jsText = await res.text();
        const blob = new Blob([jsText], { type: 'application/javascript' });
        const blobUrl = URL.createObjectURL(blob);
        // @vite-ignore
        const mod = await import(/* @vite-ignore */ blobUrl).finally(() => URL.revokeObjectURL(blobUrl));
        if (!active || !containerRef.current) return;

        moduleRef.current = mod;

        const runProjectAction = async (projectPath: string, action: 'archive' | 'delete') => {
          const run = projectActionsRef.current;
          return run ? run(projectPath, action) : { ok: false as const, error: 'Project actions are not available here' };
        };

        const runSessionAction = async (sessionId: string, action: 'archive' | 'delete') => {
          const run = sessionActionsRef.current;
          return run ? run(sessionId, action) : { ok: false as const, error: 'Session actions are not available here' };
        };

        // The host surface handed to the plugin module, distinct from the
        // app's own `api` client that backs `rpc` below.
        const pluginHostApi = {
          get context(): PluginContext { return contextRef.current; },

          onContextChange(cb: (ctx: PluginContext) => void): () => void {
            contextCallbacks.add(cb);
            return () => contextCallbacks.delete(cb);
          },

          async rpc(method: string, path: string, body?: unknown): Promise<unknown> {
            const res = await api.plugins.rpc(pluginName, method, path, body);
            if (!res.ok) throw new Error(`RPC error ${res.status}`);
            return res.json();
          },

          // Archive (hide, keep sessions) or delete (also sessions and transcripts) a project by its path, as the
          // sidebar does. Plugins feature-detect these; hosts without them simply lack the functions.
          archiveProject: (projectPath: string) => runProjectAction(projectPath, 'archive'),
          deleteProject: (projectPath: string) => runProjectAction(projectPath, 'delete'),
          // Archive or delete a single session (e.g. one that shares its project with others).
          archiveSession: (sessionId: string) => runSessionAction(sessionId, 'archive'),
          deleteSession: (sessionId: string) => runSessionAction(sessionId, 'delete'),
        };

        await mod.mount?.(container, pluginHostApi);
        if (!active) {
          try { mod.unmount?.(container); } catch { /* ignore */ }
          moduleRef.current = null;
          return;
        }
      } catch (err) {
        if (!active) return;
        console.error(`[Plugin:${pluginName}] Failed to load:`, err);
        setLoadError(String(err));
      }
    })();

    return () => {
      active = false;
      try { moduleRef.current?.unmount?.(container); } catch { /* ignore */ }
      contextCallbacks.clear();
      moduleRef.current = null;
    };
  }, [pluginName, plugin?.entry, plugin?.enabled, accountChanges]); // re-mount when plugin, enabled state or account changes

  return (
    <div className="relative h-full w-full overflow-auto">
      <div ref={containerRef} className={pluginName === CLAUDE_USAGE_PLUGIN ? 'w-full' : 'h-full w-full overflow-auto'} />
      {/* At the bottom of the page, in one scroll with the plugin: the plugin's own updates never touch it. */}
      {pluginName === CLAUDE_USAGE_PLUGIN && <CodeModeUsageCard />}
      {loadError && (
        <div className="absolute inset-0 p-4 text-[13px] text-red-600">
          {t('common:misc.pluginLoadFailed', { error: loadError })}
        </div>
      )}
    </div>
  );
}
