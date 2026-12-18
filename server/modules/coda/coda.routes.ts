import express from 'express';

import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

import type { createCodaService } from './coda-requests.service.js';

/** `/api/coda`, behind the user's login: the queue panel beside the chat reads the project's queue, sends pause and resume, and hides a "waiting for you" item. */
export function createCodaRouter(service: ReturnType<typeof createCodaService>): express.Router {
  const router = express.Router();
  router.get('/', asyncHandler(async (req, res) => {
    const projectPath = typeof req.query.projectPath === 'string' ? req.query.projectPath : '';
    if (!projectPath) throw new AppError('projectPath is required.', { code: 'CODA_PROJECT_REQUIRED', statusCode: 400 });
    res.json(createApiSuccessResponse(service.snapshot(projectPath)));
  }));
  router.post('/waiting/hide', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as { projectPath?: unknown; source?: unknown; text?: unknown };
    if (typeof body.projectPath !== 'string' || typeof body.source !== 'string' || typeof body.text !== 'string') {
      throw new AppError('projectPath, source and text are required.', { code: 'INVALID_REQUEST_BODY', statusCode: 400 });
    }
    res.json(createApiSuccessResponse(service.hideWaiting({ projectPath: body.projectPath, source: body.source, text: body.text })));
  }));
  router.post('/sessions/:sessionId/tasks/:taskId', asyncHandler(async (req, res) => {
    const action = (req.body as { action?: unknown } | undefined)?.action;
    res.json(createApiSuccessResponse(await service.send({
      sessionId: String(req.params.sessionId),
      taskId: String(req.params.taskId),
      action: action as 'pause' | 'resume',
    })));
  }));
  return router;
}
