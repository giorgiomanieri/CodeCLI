import express from 'express';
import type { Request, RequestHandler } from 'express';

import { AppError, asyncHandler, createApiSuccessResponse, getClientAddress, isTunnelRequest } from '@/shared/utils.js';

import { getRequestPhone } from './phones.gate.js';
import type { createPhonesService } from './phones.service.js';

type PhonesRouterDependencies = {
  service: ReturnType<typeof createPhonesService>;
  authenticateToken: RequestHandler;
  /** The usual session of the interface, bound to the phone. */
  issueSession: (userId: number, phoneId: string) => { token: string; user: { id: number; username: string } };
  getVapidPublicKey: () => string;
};

function readUserId(req: Request): number {
  return Number((req as Request & { user?: { id?: unknown } }).user?.id);
}

function readPhone(req: Request): { id: string; userId: number } {
  const phone = getRequestPhone(req);
  if (!phone) throw new AppError('A paired phone is required.', { code: 'PHONE_REQUIRED', statusCode: 403 });
  return phone;
}

/** Keeps what is for the app to the tunnel, where the phone is known. */
const onlyFromTunnel: RequestHandler = (req, res, next) => {
  if (isTunnelRequest(req)) next();
  else res.status(404).end();
};

/** `/api/phones`: the first four for the Android app, the others for the settings page. Mounted by the server entrypoint. */
export function createPhonesRouter({ service, authenticateToken, issueSession, getVapidPublicKey }: PhonesRouterDependencies): express.Router {
  const router = express.Router();
  const readBody = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

  router.post('/claim', onlyFromTunnel, asyncHandler(async (req, res) => {
    const { code, name } = readBody(req);
    // Cloudflare names the device that called it, and replaces what the caller says.
    const address = String(req.headers['cf-connecting-ip'] ?? getClientAddress(req));
    res.json(createApiSuccessResponse(service.claim(code, name, address)));
  }));
  router.post('/session', onlyFromTunnel, asyncHandler(async (req, res) => {
    const phone = readPhone(req);
    res.json(createApiSuccessResponse(issueSession(phone.userId, phone.id)));
  }));
  router.get('/self', onlyFromTunnel, asyncHandler(async (req, res) => {
    readPhone(req);
    res.json(createApiSuccessResponse({ vapidPublicKey: getVapidPublicKey() }));
  }));
  router.put('/push', onlyFromTunnel, asyncHandler(async (req, res) => {
    service.savePush(readPhone(req).id, req.body);
    res.json(createApiSuccessResponse({ saved: true }));
  }));

  router.get('/', authenticateToken, asyncHandler(async (req, res) => { res.json(createApiSuccessResponse(service.list(readUserId(req)))); }));
  router.post('/pairing', authenticateToken, asyncHandler(async (req, res) => { res.json(createApiSuccessResponse(await service.createPairing(readUserId(req)))); }));
  router.delete('/:id', authenticateToken, asyncHandler(async (req, res) => {
    service.disconnect(String(req.params.id));
    res.json(createApiSuccessResponse(service.list(readUserId(req))));
  }));
  return router;
}
