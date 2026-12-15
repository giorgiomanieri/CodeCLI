import express from 'express';

import { isLoopbackAddress } from '@/modules/claude-hooks/index.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

import { revealPath } from './reveal-path.service.js';
import type { createSystemUpdateService } from './system.service.js';

/** Creates thin system routes that delegate update execution to the service. */
export function createSystemRouter(
  systemUpdateService: ReturnType<typeof createSystemUpdateService>,
): express.Router {
  const router = express.Router();

  router.post('/update', async (_request, response, next) => {
    try {
      const result = await systemUpdateService.updateSystem();
      response.status(result.success ? 200 : 500).json(result);
    } catch (error) {
      next(error);
    }
  });

  // Only for a browser on this computer: from a phone the window would open on somebody else's screen.
  router.post('/reveal-path', asyncHandler(async (request, response) => {
    if (!isLoopbackAddress(request.socket.remoteAddress)) {
      throw new AppError('Paths open only on the computer CodeCLI runs on.', { code: 'REVEAL_PATH_NOT_LOCAL', statusCode: 403 });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const path = await revealPath({
      path: typeof body.path === 'string' ? body.path : '',
      projectId: typeof body.projectId === 'string' ? body.projectId : '',
      isOpenedByCaller: body.isOpenedByCaller === true,
    });
    response.json(createApiSuccessResponse({ path }));
  }));

  return router;
}
