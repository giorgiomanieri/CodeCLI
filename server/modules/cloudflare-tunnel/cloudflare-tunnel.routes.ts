import express from 'express';

import { asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

import type { createCloudflareTunnelService } from './cloudflare-tunnel.service.js';

/** `/api/cloudflare-tunnel`: each call answers with the status it leaves. Mounted by the server entrypoint behind `authenticateToken`. */
export function createCloudflareTunnelRouter(service: ReturnType<typeof createCloudflareTunnelService>): express.Router {
  const router = express.Router();
  const readBody = (req: express.Request) => (req.body ?? {}) as Record<string, unknown>;
  router.get('/', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.getStatus())); }));
  router.post('/install', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.install())); }));
  router.post('/sign-in', asyncHandler(async (req, res) => {
    res.json(createApiSuccessResponse(await service.signIn({ useOtherDomain: readBody(req).useOtherDomain === true })));
  }));
  router.post('/address', asyncHandler(async (req, res) => {
    const { hostname } = readBody(req);
    res.json(createApiSuccessResponse(await service.createAddress(typeof hostname === 'string' ? hostname : '')));
  }));
  router.post('/enable', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.enable())); }));
  router.post('/disable', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.disable())); }));
  router.delete('/', asyncHandler(async (_req, res) => { res.json(createApiSuccessResponse(await service.remove())); }));
  return router;
}
