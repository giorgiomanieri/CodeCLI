import { sessionsDb } from '@/modules/database/index.js';
import { sessionsService } from '@/modules/providers/index.js';
import { AppError } from '@/shared/utils.js';

/** How deep nested sessions may go, so a session that creates sessions cannot go on forever. */
const MAX_DEPTH = 3;
const MAX_CHILDREN = 20;
const MAX_NAME_LENGTH = 120;

type NestedSessionsDependencies = {
  /** Announces the new row, so every open sidebar shows it at once. */
  announce: (sessionId: string) => Promise<void>;
  /** Runs the session's first turn on the server, with no client attached. */
  runTurn: (sessionId: string, prompt: string) => Promise<{ started: boolean; error: string | null }>;
  isRunning: (sessionId: string) => boolean;
  /** Whether the session's terminal is on: only then can other sessions write to it. */
  isOpen: (sessionId: string) => boolean;
};

export type NestedSessionSummary = { sessionId: string; name: string; running: boolean; open: boolean; updatedAt: string | null };

/**
 * Creates and lists sessions nested under another one: independent Claude Code
 * sessions with their own context and transcript, shown under their parent.
 * Used by the nested-sessions routes, for the sidebar menu and for Claude's
 * own `create_nested_session` tool.
 */
export function createNestedSessionsService(dependencies: NestedSessionsDependencies) {
  const requireParent = (parentSessionId: string) => {
    const parent = parentSessionId ? sessionsDb.getSessionById(parentSessionId) : null;
    if (!parent) {
      throw new AppError('The parent session was not found.', { code: 'PARENT_SESSION_NOT_FOUND', statusCode: 404 });
    }
    if (!parent.project_path) {
      throw new AppError('The parent session has no project folder.', { code: 'PARENT_SESSION_WITHOUT_PROJECT', statusCode: 409 });
    }
    return { ...parent, project_path: parent.project_path };
  };

  const depthOf = (sessionId: string): number => {
    let depth = 0;
    let current = sessionsDb.getSessionById(sessionId)?.launched_by_session_id ?? null;
    while (current && depth < MAX_DEPTH) {
      depth += 1;
      current = sessionsDb.getSessionById(current)?.launched_by_session_id ?? null;
    }
    return depth;
  };

  return {
    async create(input: { parentSessionId: string; name: string; prompt?: string }): Promise<{ sessionId: string; name: string; started: boolean }> {
      const parent = requireParent(input.parentSessionId);
      const name = input.name.trim().slice(0, MAX_NAME_LENGTH);
      const prompt = input.prompt?.trim() ?? '';
      if (!name) {
        throw new AppError('A name is required.', { code: 'NESTED_SESSION_NAME_REQUIRED', statusCode: 400 });
      }
      if (depthOf(parent.session_id) >= MAX_DEPTH) {
        throw new AppError(`Sessions can be nested ${MAX_DEPTH} levels deep at most.`, { code: 'NESTED_SESSION_TOO_DEEP', statusCode: 409, params: { max: MAX_DEPTH } });
      }
      if (sessionsDb.getNestedSessions(parent.session_id).length >= MAX_CHILDREN) {
        throw new AppError(`A session can have ${MAX_CHILDREN} nested sessions at most.`, { code: 'NESTED_SESSION_LIMIT', statusCode: 409, params: { max: MAX_CHILDREN } });
      }

      // With a prompt the first turn runs here, and Claude names the transcript
      // itself. Without one the session waits for the person, whose terminal
      // starts Claude under the id chosen now.
      const { sessionId } = prompt
        ? sessionsService.createAppSession('claude', parent.project_path, prompt)
        : sessionsService.createTerminalSession(parent.project_path);
      sessionsDb.updateSessionCustomName(sessionId, name);
      sessionsDb.nestSessionUnder(sessionId, parent.session_id);
      await dependencies.announce(sessionId);

      if (prompt) {
        // Not awaited: the turn can last hours, and the caller only needs to know the session exists.
        void dependencies.runTurn(sessionId, prompt)
          .then((result) => {
            if (result.error) console.error(`[Nested sessions] First turn of ${sessionId} failed: ${result.error}`);
          })
          .catch((error) => console.error(`[Nested sessions] First turn of ${sessionId} failed:`, error));
      }
      return { sessionId, name, started: Boolean(prompt) };
    },

    list(parentSessionId: string): NestedSessionSummary[] {
      requireParent(parentSessionId);
      return sessionsDb.getNestedSessions(parentSessionId).map((row) => ({
        sessionId: row.session_id,
        name: row.custom_name ?? '',
        running: dependencies.isRunning(row.session_id),
        open: dependencies.isOpen(row.session_id),
        updatedAt: row.updated_at ?? null,
      }));
    },
  };
}

export type NestedSessionsService = ReturnType<typeof createNestedSessionsService>;
