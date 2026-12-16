import path from 'node:path';

// cross-spawn: drop-in spawn with Windows .cmd/PATHEXT resolution.
import spawn from 'cross-spawn';

import { appConfigDb, sessionsDb } from '@/modules/database/index.js';
import { appDataDir } from '@/shared/app-identity.js';
import { resolveClaudeCodeExecutablePath, withSdkRunMarker } from '@/shared/claude-cli-path.js';
import { PARENT_SESSION_ENV } from '@/shared/nested-sessions-mcp.js';

import { createChromeTasksService } from './chrome-tasks.service.js';

const ENABLED_KEY = 'chrome_tasks_enabled';

/** Created once by the server; `announce` reaches the open chats through the websocket module. */
export const createChromeTasks = (announce: () => void) => createChromeTasksService({
  announce,
  isEnabled: () => appConfigDb.get(ENABLED_KEY) === 'true',
  saveEnabled: (enabled) => appConfigDb.set(ENABLED_KEY, String(enabled)),
  getProjectPath: (sessionId) => (sessionId ? sessionsDb.getSessionById(sessionId)?.project_path ?? null : null),
  rootFolder: path.join(appDataDir(), 'chrome-tasks'),
  spawnClaude: (args, cwd) => {
    // The marker keeps CodeCLI's hooks out of the helper: no chat shows it.
    const env = withSdkRunMarker(process.env);
    delete env[PARENT_SESSION_ENV];
    return spawn(resolveClaudeCodeExecutablePath() ?? 'claude', args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  },
});

export { createChromeTasksRouter } from './chrome-tasks.routes.js';
export type { ChromeTasksService } from './chrome-tasks.service.js';
