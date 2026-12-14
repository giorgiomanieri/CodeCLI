import os from 'node:os';
import path from 'node:path';
import { promises as fsPromises } from 'node:fs';

import chokidar, { type FSWatcher } from 'chokidar';

import { sessionsDb } from '@/modules/database/index.js';
import { broadcastToConnectedClients } from '@/modules/websocket/index.js';

const SUBAGENT_FILE_PATTERN = /^agent-.+\.jsonl$/;
const DEFAULT_THROTTLE_MS = 1_000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;

export type SubagentsUpdatedEvent = {
  kind: 'subagents_updated';
  providerSessionId: string;
  /** App session id, when the sessions DB already knows this provider session. */
  sessionId?: string;
  agentId: string;
  lastActivityAt: string;
};

export type SubagentsWatcherOptions = {
  broadcast?: (payload: string) => void;
  resolveSessionId?: (providerSessionId: string) => string | undefined;
  throttleMs?: number;
  pollIntervalMs?: number;
};

type ThrottleState = { lastEmitAt: number; trailingTimer: NodeJS.Timeout | null };

let watcher: FSWatcher | null = null;
const throttleStates = new Map<string, ThrottleState>();

/**
 * Layout under the root: <project>/<providerSessionId>/subagents/agent-<id>.jsonl.
 * Everything else (session transcripts, tool-results, ...) is ignored so the
 * watcher never polls files it does not care about.
 */
function createSubagentsIgnoredMatcher(rootPath: string): (watchedPath: string) => boolean {
  return (watchedPath) => {
    const relative = path.relative(rootPath, watchedPath);
    if (!relative) return false;
    const segments = relative.split(path.sep);
    if (segments.length > 4) return true;
    if (segments.length === 2 && segments[1].endsWith('.jsonl')) return true;
    if (segments.length >= 3 && segments[2] !== 'subagents') return true;
    if (segments.length === 4 && !SUBAGENT_FILE_PATTERN.test(segments[3])) return true;
    return false;
  };
}

function defaultResolveSessionId(providerSessionId: string): string | undefined {
  try {
    return sessionsDb.getSessionByProviderSessionId(providerSessionId)?.session_id ?? undefined;
  } catch {
    return undefined;
  }
}

export async function initializeSubagentsWatcher(
  rootPath: string = path.join(os.homedir(), '.claude', 'projects'),
  options: SubagentsWatcherOptions = {},
): Promise<void> {
  await closeSubagentsWatcher();

  const broadcast = options.broadcast ?? ((payload: string) => broadcastToConnectedClients(payload));
  const resolveSessionId = options.resolveSessionId ?? defaultResolveSessionId;
  const throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  const emit = async (filePath: string, key: string): Promise<void> => {
    try {
      const stats = await fsPromises.stat(filePath);
      const segments = path.relative(rootPath, filePath).split(path.sep);
      const sessionId = resolveSessionId(segments[1]);
      const event: SubagentsUpdatedEvent = {
        kind: 'subagents_updated',
        providerSessionId: segments[1],
        ...(sessionId ? { sessionId } : {}),
        agentId: segments[3].replace(/^agent-/, '').replace(/\.jsonl$/, ''),
        lastActivityAt: stats.mtime.toISOString(),
      };
      broadcast(JSON.stringify(event));
    } catch (error) {
      // The file can vanish between the event and the stat; nothing to report then.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('Subagents watcher failed to broadcast update:', error);
      }
    } finally {
      const state = throttleStates.get(key);
      if (state) state.lastEmitAt = Date.now();
    }
  };

  const onFileEvent = (filePath: string): void => {
    const segments = path.relative(rootPath, filePath).split(path.sep);
    if (segments.length !== 4 || segments[2] !== 'subagents' || !SUBAGENT_FILE_PATTERN.test(segments[3])) return;

    const key = `${segments[1]}/${segments[3]}`;
    const state = throttleStates.get(key);
    const now = Date.now();
    if (!state) {
      throttleStates.set(key, { lastEmitAt: now, trailingTimer: null });
      void emit(filePath, key);
      return;
    }
    if (state.trailingTimer) return;
    const wait = state.lastEmitAt + throttleMs - now;
    if (wait <= 0) {
      state.lastEmitAt = now;
      void emit(filePath, key);
      return;
    }
    // Inside the window: send one trailing update so the last write is not lost.
    state.trailingTimer = setTimeout(() => {
      state.trailingTimer = null;
      state.lastEmitAt = Date.now();
      void emit(filePath, key);
    }, wait);
    state.trailingTimer.unref?.();
  };

  await fsPromises.mkdir(rootPath, { recursive: true });
  watcher = chokidar
    .watch(rootPath, {
      ignored: createSubagentsIgnoredMatcher(rootPath),
      ignoreInitial: true,
      followSymlinks: false,
      depth: 4,
      usePolling: true,
      interval: pollIntervalMs,
      binaryInterval: pollIntervalMs,
    })
    .on('add', onFileEvent)
    .on('change', onFileEvent)
    .on('error', (error) => console.error('Subagents watcher error:', error));
}

export async function closeSubagentsWatcher(): Promise<void> {
  for (const state of throttleStates.values()) {
    if (state.trailingTimer) clearTimeout(state.trailingTimer);
  }
  throttleStates.clear();
  const current = watcher;
  watcher = null;
  if (current) {
    try {
      await current.close();
    } catch (error) {
      console.error('Failed to close subagents watcher:', error);
    }
  }
}
