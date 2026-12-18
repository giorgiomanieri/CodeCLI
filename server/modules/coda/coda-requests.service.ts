import { AppError } from '@/shared/utils.js';
import type { CodaSnapshot, CodaTask } from '@/shared/types.js';

import { hideWaitingItem, readCodaSnapshot, USER_WAITING_SOURCE } from './coda.service.js';

type CodaAction = 'pause' | 'resume';
type SessionRow = { session_id: string; custom_name?: string | null; project_path?: string | null; provider: string; isArchived?: number | boolean | null };
type TerminalOutcome = 'ready' | 'delivered' | 'dialog' | 'ended' | 'timeout';

type CodaServiceDependencies = {
  findSession: (sessionId: string) => SessionRow | null | undefined;
  /** Every session of the project, archived ones included. */
  listSessions: (projectPath: string) => SessionRow[];
  /** Whether the session's terminal is on: then the message is typed there. */
  isOpen: (sessionId: string) => boolean;
  /** Whether the server runs a turn of the session: then the message goes into it. */
  hasServerTurn: (sessionId: string) => boolean;
  typeInTerminal: (input: { sessionId: string; projectPath: string; message: string }) => Promise<TerminalOutcome>;
  steer: (sessionId: string, message: string) => Promise<boolean>;
  runTurn: (sessionId: string, message: string) => Promise<{ started: boolean; error: string | null }>;
};

const nameOf = (row: SessionRow) => row.custom_name?.trim() || `Session ${row.session_id.slice(0, 8)}`;

/** What the session reads when the person presses pause or resume on one of its tasks. Used by send, and named in the queue rules. */
export function codaMessage(action: CodaAction, task: CodaTask): string {
  return `[CodeCLI queue] ${action} task ${task.id}: «${task.text.replace(/\s+/g, ' ').trim()}»`;
}

/**
 * The queue panel's server side: a project's queue, and pause or resume of one task, delivered to the session that owns it
 * (typed into its open terminal, into its running server turn, or as a new turn). Used by the coda routes.
 */
export function createCodaService(dependencies: CodaServiceDependencies) {
  const known = (rows: SessionRow[]) => rows
    .filter((row) => row.provider === 'claude')
    .map((row) => ({ sessionId: row.session_id, name: nameOf(row), archived: Boolean(row.isArchived) }));

  return {
    snapshot(projectPath: string): CodaSnapshot {
      return readCodaSnapshot(projectPath, known(dependencies.listSessions(projectPath)));
    },

    /** The ✕ beside a "waiting for you" item: `source` is the session that wrote it, or `utente` for the project file. */
    hideWaiting(input: { projectPath: string; source: string; text: string }): { hidden: true } {
      const sessions = known(dependencies.listSessions(input.projectPath));
      // Only a project CodeCLI knows, and only one of its sessions: nothing else is written.
      if (sessions.length === 0) {
        throw new AppError('This project has no queue.', { code: 'CODA_PROJECT_NOT_FOUND', statusCode: 404 });
      }
      if (input.source !== USER_WAITING_SOURCE && !sessions.some((session) => session.sessionId === input.source)) {
        throw new AppError('This session is not in the queue.', { code: 'CODA_SESSION_NOT_FOUND', statusCode: 404 });
      }
      if (!input.text.trim()) {
        throw new AppError('The item is empty.', { code: 'CODA_ITEM_REQUIRED', statusCode: 400 });
      }
      hideWaitingItem(input.projectPath, input.source, input.text);
      return { hidden: true };
    },

    async send(input: { sessionId: string; taskId: string; action: CodaAction }): Promise<{ via: 'terminal' | 'turn' | 'new-turn' }> {
      if (input.action !== 'pause' && input.action !== 'resume') {
        throw new AppError('The action is "pause" or "resume".', { code: 'CODA_ACTION', statusCode: 400 });
      }
      const row = dependencies.findSession(input.sessionId);
      if (!row || row.provider !== 'claude' || !row.project_path) {
        throw new AppError('This session is not in the queue.', { code: 'CODA_SESSION_NOT_FOUND', statusCode: 404 });
      }
      if (row.isArchived) {
        throw new AppError('This session is archived.', { code: 'CODA_SESSION_ARCHIVED', statusCode: 409 });
      }
      const projectPath = row.project_path;
      const [session] = readCodaSnapshot(projectPath, known([row])).sessions;
      const task = session?.tasks.find((item) => item.id === input.taskId);
      if (!task) {
        throw new AppError('This task is no longer in the session\'s queue.', { code: 'CODA_TASK_NOT_FOUND', statusCode: 404 });
      }
      if ((input.action === 'pause') === (task.state === 'inPausa')) {
        throw new AppError(input.action === 'pause' ? 'This task is already paused.' : 'This task is not paused.', { code: 'CODA_TASK_STATE', statusCode: 409 });
      }

      const message = codaMessage(input.action, task);
      if (dependencies.isOpen(row.session_id)) {
        const outcome = await dependencies.typeInTerminal({ sessionId: row.session_id, projectPath, message });
        if (outcome === 'dialog') {
          throw new AppError('The session waits for an answer in its chat: answer it first.', { code: 'CODA_SESSION_WAITS_FOR_USER', statusCode: 409 });
        }
        if (outcome !== 'delivered') {
          throw new AppError('The message did not reach the session.', { code: 'CODA_NOT_DELIVERED', statusCode: 502 });
        }
        return { via: 'terminal' };
      }
      if (dependencies.hasServerTurn(row.session_id) && await dependencies.steer(row.session_id, message)) {
        return { via: 'turn' };
      }
      const started = await dependencies.runTurn(row.session_id, message);
      if (!started.started) {
        throw new AppError(`The message did not reach the session: ${started.error ?? 'unknown error'}`, { code: 'CODA_NOT_DELIVERED', statusCode: 502 });
      }
      return { via: 'new-turn' };
    },
  };
}
