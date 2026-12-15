import express from 'express';

import type { createSessionMoveService } from '@/modules/projects/services/session-move.service.js';
import { asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

/** `/api/session-moves`, behind the user's login: a session dropped on another project in the sidebar. */
export function createSessionMovesRouter(service: ReturnType<typeof createSessionMoveService>): express.Router {
  const router = express.Router();
  router.post('/', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(createApiSuccessResponse(service.move(
      typeof body.sessionId === 'string' ? body.sessionId : '',
      typeof body.projectId === 'string' ? body.projectId : '',
    )));
  }));
  return router;
}
