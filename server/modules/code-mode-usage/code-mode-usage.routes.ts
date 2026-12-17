import express from 'express';

import { asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

import type { createCodeModeUsageService } from './code-mode-usage.service.js';

/** `/api/code-mode-usage`, behind the user's login: the box at the top of the Claude usage tab. */
export function createCodeModeUsageRouter(service: ReturnType<typeof createCodeModeUsageService>): express.Router {
  const router = express.Router();
  router.get('/', asyncHandler(async (_req, res) => {
    res.json(createApiSuccessResponse(await service.summary()));
  }));
  return router;
}
