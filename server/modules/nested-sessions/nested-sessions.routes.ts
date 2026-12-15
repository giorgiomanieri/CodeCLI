import express from 'express';

import { asyncHandler, createApiSuccessResponse, secretsMatch } from '@/shared/utils.js';

import type { NestedSessionsService } from './nested-sessions.service.js';

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** `/api/nested-sessions`, behind the user's login: the sidebar's "new nested session". */
export function createNestedSessionsRouter(service: NestedSessionsService): express.Router {
  const router = express.Router();
  router.post('/', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const created = await service.create({
      parentSessionId: str(body.parentSessionId),
      name: str(body.name),
      prompt: str(body.prompt),
    });
    res.status(201).json(createApiSuccessResponse(created));
  }));
  return router;
}

/**
 * `/api/nested-sessions-mcp`, called by nested-sessions-mcp.ts, the tool server
 * Claude runs inside a session. It answers only this machine and only with the
 * local hook token; the parent is the session the caller runs in.
 */
export function createNestedSessionsToolRouter(
  service: NestedSessionsService,
  access: { getToken: () => string; isLocal: (address: string | undefined) => boolean },
): express.Router {
  const router = express.Router();
  router.use((req, res, next) => {
    const token = str(req.headers['x-codecli-hook-token']);
    if (!access.isLocal(req.socket.remoteAddress) || !token || !secretsMatch(token, access.getToken())) {
      res.status(401).json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Not allowed.' } });
      return;
    }
    next();
  });
  router.post('/create', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.status(201).json(createApiSuccessResponse(await service.create({
      parentSessionId: str(body.parentSessionId),
      name: str(body.name),
      prompt: str(body.prompt),
    })));
  }));
  router.post('/list', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(createApiSuccessResponse({ sessions: service.list(str(body.parentSessionId)) }));
  }));
  return router;
}
