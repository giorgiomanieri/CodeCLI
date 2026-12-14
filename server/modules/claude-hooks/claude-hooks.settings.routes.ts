import express from 'express';

import { getHookStatus, installHooks, uninstallHooks } from './claude-hooks.installer.js';

/**
 * `/api/claude-hooks-settings`: lets the signed-in user check, install and
 * remove the CloudCLI hook entries in Claude Code's `settings.json`. Mounted
 * behind `authenticateToken`.
 */
export function createClaudeHooksSettingsRouter(deps: { settingsPath?: string } = {}) {
  const router = express.Router();
  const fail = (res: express.Response, error: unknown) => {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  };

  router.get('/', async (_req, res) => {
    res.json(await getHookStatus(deps.settingsPath));
  });

  router.post('/install', async (_req, res) => {
    try {
      await installHooks(deps.settingsPath);
      res.json(await getHookStatus(deps.settingsPath));
    } catch (error) {
      fail(res, error);
    }
  });

  router.post('/uninstall', async (_req, res) => {
    try {
      await uninstallHooks(deps.settingsPath);
      res.json(await getHookStatus(deps.settingsPath));
    } catch (error) {
      fail(res, error);
    }
  });

  return router;
}
