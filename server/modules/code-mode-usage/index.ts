import path from 'node:path';

import { resolveClaudeConfigDir } from '@/shared/utils.js';

import { createCodeModeUsageRouter } from './code-mode-usage.routes.js';
import { createCodeModeUsageService } from './code-mode-usage.service.js';

/** Mounted by the server at /api/code-mode-usage: tokens in Code Mode and in classic mode, from Claude Code's transcripts. */
export const codeModeUsageRoutes = createCodeModeUsageRouter(
  createCodeModeUsageService({ projectsDir: () => path.join(resolveClaudeConfigDir(), 'projects') }),
);
