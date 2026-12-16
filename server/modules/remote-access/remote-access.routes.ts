import express from 'express';

import { asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

import type { createRemoteAccessService } from './remote-access.service.js';

/** `/api/remote-access`: each call answers with the status it leaves. Mounted by the server entrypoint behind `authenticateToken`. */
export function createRemoteAccessRouter(service: ReturnType<typeof createRemoteAccessService>): express.Router {
  const router = express.Router();
  router.get('/', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.getStatus())); }));
  router.post('/install', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.install())); }));
  router.post('/connect', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.connect())); }));
  router.post('/enable', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.enable())); }));
  router.post('/disable', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.disable())); }));
  return router;
}
