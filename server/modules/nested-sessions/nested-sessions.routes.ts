import express from 'express';

import type { ProjectToolsService } from '@/modules/projects/index.js';
import { AppError, asyncHandler, createApiSuccessResponse, secretsMatch } from '@/shared/utils.js';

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
 * local hook token; the parent is the session the caller runs in. The same
 * tool server offers the sidebar's projects.
 */
export function createNestedSessionsToolRouter(
  service: NestedSessionsService,
  projects: ProjectToolsService,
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
  router.post('/projects/list', asyncHandler(async (_req, res) => {
    res.json(createApiSuccessResponse({ projects: await projects.list() }));
  }));
  router.post('/projects/add', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.status(201).json(createApiSuccessResponse(await projects.add({
      path: str(body.path).trim(),
      name: str(body.name),
      createFolder: body.createFolder === true,
    })));
  }));
  router.post('/projects/rename', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(createApiSuccessResponse(await projects.rename({ project: str(body.project).trim(), name: str(body.name) })));
  }));
  router.post('/projects/archive', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.archived !== 'boolean') {
      throw new AppError('archived must be true or false.', { code: 'INVALID_ARCHIVED', statusCode: 400 });
    }
    res.json(createApiSuccessResponse(await projects.setArchived({ project: str(body.project).trim(), archived: body.archived })));
  }));
  return router;
}
