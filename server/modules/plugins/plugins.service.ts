import { AppError } from '@/shared/utils.js';

type PluginManifest = Record<string, unknown> & {
  name: string;
  dirName?: string;
  enabled?: boolean;
  server?: unknown;
};

type PluginConfig = Record<string, { enabled?: boolean; secrets?: Record<string, unknown> }>;

type PluginDependencies = {
  scanPlugins(): PluginManifest[];
  readConfig(): PluginConfig;
  saveConfig(config: PluginConfig): void;
  getPluginDirectory(pluginName: string): string | null;
  getPluginsDirectory(): string;
  resolveAsset(pluginName: string, assetPath: string): string | null;
  assetIsFile(assetPath: string): boolean;
  contentType(assetPath: string): string;
  install(url: string): Promise<unknown>;
  update(pluginName: string): Promise<unknown>;
  uninstall(pluginName: string): Promise<unknown>;
  startServer(pluginName: string, pluginDirectory: string, serverConfig: unknown): Promise<number>;
  stopServer(pluginName: string): Promise<void>;
  getServerPort(pluginName: string): number | undefined;
  isServerRunning(pluginName: string): boolean;
  joinPath(...parts: string[]): string;
  logError(message: string, error: unknown): void;
  /** The account the plugin reports on; null when it reports on none, or none is in use now. */
  getAccountInUse(pluginName: string): Promise<string | null>;
};

function validatePluginName(pluginName: string): void {
  if (!/^[a-zA-Z0-9_-]+$/.test(pluginName)) {
    throw new AppError('Invalid plugin name', { code: 'INVALID_PLUGIN_NAME', statusCode: 400 });
  }
}

function normalizePluginManifest(value: unknown): PluginManifest {
  if (typeof value !== 'object' || value === null) {
    throw new AppError('Plugin manifest is invalid', {
      code: 'INVALID_PLUGIN_MANIFEST',
      statusCode: 400,
    });
  }
  const manifest = value as Record<string, unknown>;
  if (typeof manifest.name !== 'string') {
    throw new AppError('Plugin manifest is missing its name', {
      code: 'INVALID_PLUGIN_MANIFEST',
      statusCode: 400,
    });
  }
  return manifest as PluginManifest;
}

/** Creates plugin-management workflows around loader and process adapters. */
export function createPluginsService(dependencies: PluginDependencies) {
  // The account each plugin server last answered for, and the servers now stopping because it changed.
  const answeredFor = new Map<string, string>();
  const stopping = new Map<string, Promise<void>>();

  /**
   * A usage plugin keeps its last reading for minutes, whoever it belongs to. Its server is stopped when the
   * account changes, so the next request starts one that remembers nothing of the previous account.
   */
  async function dropReadingsOfPreviousAccount(pluginName: string): Promise<void> {
    let account: string | null = null;
    try {
      account = await dependencies.getAccountInUse(pluginName);
    } catch (error) {
      dependencies.logError(`Could not read the account in use for ${pluginName}`, error);
    }
    if (account !== null) {
      const previous = answeredFor.get(pluginName);
      // Set before the stop: requests come in pairs, and only the first may stop the server.
      answeredFor.set(pluginName, account);
      if (previous !== undefined && previous !== account && dependencies.isServerRunning(pluginName)) {
        stopping.set(pluginName, dependencies.stopServer(pluginName).finally(() => stopping.delete(pluginName)));
      }
    }
    await stopping.get(pluginName);
  }

  async function startServerIfAvailable(plugin: PluginManifest): Promise<void> {
    if (!plugin.server || dependencies.isServerRunning(plugin.name)) return;
    const pluginDirectory = dependencies.getPluginDirectory(plugin.name);
    if (!pluginDirectory) return;
    try {
      await dependencies.startServer(plugin.name, pluginDirectory, plugin.server);
    } catch (error) {
      dependencies.logError(`Failed to start plugin server for ${plugin.name}`, error);
    }
  }

  return {
    list() {
      return {
        plugins: dependencies.scanPlugins().map((plugin) => ({
          ...plugin,
          serverRunning: plugin.server ? dependencies.isServerRunning(plugin.name) : false,
        })),
      };
    },
    getManifest(pluginName: string) {
      validatePluginName(pluginName);
      const plugin = dependencies.scanPlugins().find((candidate) => candidate.name === pluginName);
      if (!plugin) throw new AppError('Plugin not found', { code: 'PLUGIN_NOT_FOUND', statusCode: 404 });
      return plugin;
    },
    resolveAsset(pluginName: string, assetPath: string) {
      validatePluginName(pluginName);
      if (!assetPath) throw new AppError('No asset path specified', { code: 'PLUGIN_ASSET_REQUIRED', statusCode: 400 });
      const resolvedPath = dependencies.resolveAsset(pluginName, assetPath);
      if (!resolvedPath || !dependencies.assetIsFile(resolvedPath)) {
        throw new AppError('Asset not found', { code: 'PLUGIN_ASSET_NOT_FOUND', statusCode: 404 });
      }
      return { path: resolvedPath, contentType: dependencies.contentType(resolvedPath) };
    },
    async setEnabled(pluginName: string, enabled: unknown) {
      validatePluginName(pluginName);
      if (typeof enabled !== 'boolean') {
        throw new AppError('"enabled" must be a boolean', { code: 'INVALID_PLUGIN_ENABLED', statusCode: 400 });
      }
      const plugin = this.getManifest(pluginName);
      const config = dependencies.readConfig();
      config[pluginName] = { ...config[pluginName], enabled };
      dependencies.saveConfig(config);
      if (plugin.server && enabled) await startServerIfAvailable(plugin);
      if (plugin.server && !enabled && dependencies.isServerRunning(pluginName)) {
        await dependencies.stopServer(pluginName);
      }
      return { success: true, name: pluginName, enabled };
    },
    async install(urlInput: unknown) {
      const url = typeof urlInput === 'string' ? urlInput.trim() : '';
      if (!url || (!url.startsWith('https://') && !url.startsWith('git@'))) {
        throw new AppError('URL must start with https:// or git@', { code: 'INVALID_PLUGIN_URL', statusCode: 400 });
      }
      const plugin = normalizePluginManifest(await dependencies.install(url));
      await startServerIfAvailable(plugin);
      return { success: true, plugin };
    },
    async update(pluginName: string) {
      validatePluginName(pluginName);
      const wasRunning = dependencies.isServerRunning(pluginName);
      if (wasRunning) await dependencies.stopServer(pluginName);
      let updatedManifest: unknown;
      try {
        updatedManifest = await dependencies.update(pluginName);
      } catch (error) {
        // A failed update must not leave the plugin's server stopped. It is
        // restarted from whatever is on disk: the previous version when the
        // pull itself failed, the pulled one when npm install or the build
        // failed after it.
        if (wasRunning) {
          const previousPlugin = dependencies.scanPlugins().find((candidate) => candidate.name === pluginName);
          if (previousPlugin) await startServerIfAvailable(previousPlugin);
        }
        throw error;
      }
      const plugin = normalizePluginManifest(updatedManifest);
      if (wasRunning) await startServerIfAvailable(plugin);
      return { success: true, plugin };
    },
    async prepareRpc(pluginName: string) {
      validatePluginName(pluginName);
      await dropReadingsOfPreviousAccount(pluginName);
      let port = dependencies.getServerPort(pluginName);
      if (!port) {
        const plugin = this.getManifest(pluginName);
        if (!plugin.server) throw new AppError('Plugin server is not running', { code: 'PLUGIN_SERVER_UNAVAILABLE', statusCode: 503 });
        if (!plugin.enabled) throw new AppError('Plugin is disabled', { code: 'PLUGIN_DISABLED', statusCode: 503 });
        const pluginDirectory = dependencies.joinPath(
          dependencies.getPluginsDirectory(),
          plugin.dirName ?? plugin.name,
        );
        port = await dependencies.startServer(pluginName, pluginDirectory, plugin.server);
      }
      const secrets = dependencies.readConfig()[pluginName]?.secrets ?? {};
      return { port, secrets };
    },
    async uninstall(pluginName: string) {
      validatePluginName(pluginName);
      if (dependencies.isServerRunning(pluginName)) await dependencies.stopServer(pluginName);
      await dependencies.uninstall(pluginName);
      return { success: true, name: pluginName };
    },
  };
}
