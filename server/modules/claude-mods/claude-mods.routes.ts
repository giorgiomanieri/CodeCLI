import express from 'express';

import { isCodeModeEnabled, saveCodeModeChoice } from '@/shared/claude-code-mode.js';
import { AppError, asyncHandler, createApiSuccessResponse } from '@/shared/utils.js';

import type { createClaudeModsService } from './claude-mods.service.js';
import type { createCodeModeComparisonService } from './code-mode-comparison.service.js';

/** `/api/claude-mods`, behind the user's login: what the Mods tab lists and toggles. */
export function createClaudeModsRouter(
  service: ReturnType<typeof createClaudeModsService>,
  comparisons: ReturnType<typeof createCodeModeComparisonService>,
  /** Makes a session's running terminal take (true) or keep (false) the mode; returns whether that waits for its agent. */
  applyToTerminal: (sessionId: string, isTurnedOff: boolean) => { isWaiting: boolean },
): express.Router {
  const router = express.Router();
  router.get('/', asyncHandler(async (_req, res) => {
    res.json(createApiSuccessResponse({ mods: await service.list() }));
  }));
  router.put('/:id/enabled', asyncHandler(async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    res.json(createApiSuccessResponse({ mods: await service.setEnabled(String(req.params.id), body.enabled) }));
  }));
  // Whether the sessions the app starts from now on run in Claude's Code Mode; with a `sessionId`, that session alone.
  router.get('/code-mode', (req, res) => {
    const sessionId = typeof req.query.sessionId === 'string' && req.query.sessionId ? req.query.sessionId : null;
    res.json(createApiSuccessResponse({ enabled: isCodeModeEnabled(sessionId) }));
  });
  router.put('/code-mode', asyncHandler(async (req, res) => {
    const { enabled, sessionId: requestedId } = (req.body ?? {}) as Record<string, unknown>;
    const sessionId = typeof requestedId === 'string' && requestedId ? requestedId : null;
    if (typeof enabled !== 'boolean') {
      throw new AppError('enabled must be true or false', { code: 'INVALID_CODE_MODE', statusCode: 400 });
    }
    saveCodeModeChoice(enabled, sessionId);
    // Claude reads the choice when it starts: ending the idle terminal lets the next message resume without Code Mode.
    const { isWaiting } = sessionId ? applyToTerminal(sessionId, !enabled) : { isWaiting: false };
    res.json(createApiSuccessResponse({ enabled: isCodeModeEnabled(sessionId), isWaiting }));
  }));
  // The last comparison between Claude with and without Code Mode: read it, start one, stop it.
  router.get('/code-mode/comparison', (_req, res) => {
    res.json(createApiSuccessResponse({ comparison: comparisons.get() }));
  });
  router.post('/code-mode/comparison', (req, res) => {
    res.json(createApiSuccessResponse({ comparison: comparisons.startTask((req.body ?? {}) as Record<string, unknown>) }));
  });
  router.delete('/code-mode/comparison', (_req, res) => {
    res.json(createApiSuccessResponse({ comparison: comparisons.cancel() }));
  });
  return router;
}
