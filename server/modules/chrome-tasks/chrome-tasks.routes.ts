import express from 'express';

import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

import type { ChromeTasksService } from './chrome-tasks.service.js';

/** `/api/chrome-tasks`, behind the user's login: mounted by the server for the settings' switch and the chat's Stop button. */
export function createChromeTasksRouter(service: ChromeTasksService): express.Router {
  const router = express.Router();
  const state = () => createApiSuccessResponse({ enabled: service.isEnabled(), tasks: service.listRunning() });
  router.get('/', (_req, res) => {
    res.json(state());
  });
  router.put('/settings', asyncHandler(async (req, res) => {
    const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
    if (typeof enabled !== 'boolean') throw new AppError('enabled must be true or false.', { code: 'INVALID_ENABLED', statusCode: 400 });
    await service.setEnabled(enabled);
    res.json(state());
  }));
  router.post('/:taskId/stop', asyncHandler(async (req, res) => {
    await service.stopByUser(String(req.params.taskId));
    res.json(state());
  }));
  return router;
}
