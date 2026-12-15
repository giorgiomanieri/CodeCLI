import fs from 'node:fs/promises';
import path from 'node:path';

import { AppError } from '@/shared/utils.js';

/** One installed Claude Code mod: a plugin that ships a hooks module, so it changes Claude's interface or behaviour. */
export type ClaudeMod = {
  id: string;
  name: string;
  marketplace: string;
  version: string | null;
  description: string | null;
  enabled: boolean;
  scope: string | null;
};

type ClaudeModsDependencies = {
  /** Runs `claude <args>` and resolves its stdout; rejects with a readable message. */
  runClaude: (args: string[]) => Promise<string>;
};

const PLUGIN_ID = /^[A-Za-z0-9][\w.-]*@[A-Za-z0-9][\w.-]*$/;
const TOGGLE_SCOPES = new Set(['user', 'project', 'local']);

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** The mods panel's server side, over Claude Code's own `claude plugin` commands. Used by the claude-mods routes. */
export function createClaudeModsService({ runClaude }: ClaudeModsDependencies) {
  const list = async (): Promise<ClaudeMod[]> => {
    let plugins: Array<Record<string, unknown>>;
    try {
      const parsed = JSON.parse(await runClaude(['plugin', 'list', '--json'])) as unknown;
      plugins = Array.isArray(parsed) ? parsed as Array<Record<string, unknown>> : [];
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError('Claude Code gave an unreadable plugin list.', { code: 'CLAUDE_MODS_UNREADABLE', statusCode: 502 });
    }

    const mods = await Promise.all(plugins.map(async (plugin): Promise<ClaudeMod | null> => {
      const id = text(plugin.id);
      const directory = text(plugin.readFromFolder) ?? text(plugin.installPath);
      if (!id || !directory) return null;
      const hooks = await readJson(path.join(directory, 'hooks', 'hooks.json'));
      if (!Array.isArray(hooks?.modules) || hooks.modules.length === 0) return null;
      const manifest = await readJson(path.join(directory, '.claude-plugin', 'plugin.json'));
      const separator = id.lastIndexOf('@');
      return {
        id,
        name: text(manifest?.displayName) ?? id.slice(0, separator),
        marketplace: id.slice(separator + 1),
        version: text(plugin.version),
        description: text(manifest?.description) ?? text(hooks.description),
        enabled: plugin.enabled === true,
        scope: text(plugin.scope),
      };
    }));
    return mods.filter((mod): mod is ClaudeMod => mod !== null).sort((a, b) => a.name.localeCompare(b.name));
  };

  return {
    list,
    async setEnabled(id: string, enabled: unknown): Promise<ClaudeMod[]> {
      if (!PLUGIN_ID.test(id) || typeof enabled !== 'boolean') {
        throw new AppError('A mod id and "enabled" are required.', { code: 'INVALID_CLAUDE_MOD', statusCode: 400 });
      }
      const mod = (await list()).find((candidate) => candidate.id === id);
      if (!mod) {
        throw new AppError('This mod is not installed.', { code: 'CLAUDE_MOD_NOT_FOUND', statusCode: 404 });
      }
      if (mod.enabled !== enabled) {
        const scope = mod.scope && TOGGLE_SCOPES.has(mod.scope) ? ['--scope', mod.scope] : [];
        await runClaude(['plugin', enabled ? 'enable' : 'disable', id, ...scope]);
      }
      return list();
    },
  };
}
