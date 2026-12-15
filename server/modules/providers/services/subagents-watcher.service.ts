import path from 'node:path';
import fs, { promises as fsPromises } from 'node:fs';

import chokidar, { type FSWatcher } from 'chokidar';

import { sessionsDb } from '@/modules/database/index.js';
import { readSubagentIsRunning } from '@/modules/providers/list/claude/claude-subagents.service.js';
import { broadcastToConnectedClients } from '@/modules/websocket/index.js';
import { TRANSCRIPT_POLL_INTERVAL_MS, resolveClaudeConfigDir } from '@/shared/utils.js';

const SUBAGENT_FILE_PATTERN = /^agent-.+\.jsonl$/;
const DEFAULT_THROTTLE_MS = 1_000;
const DEFAULT_POLL_INTERVAL_MS = TRANSCRIPT_POLL_INTERVAL_MS;
// Only the subagent folders of recent sessions are polled: every folder ever
// written (about 1,600 paths on a real machine, and growing) cost a stat each
// second. A session is recent while its transcript was written in the last
// day; at most the newest 40 are kept. The list is read again every 30 s, so a
// session that becomes active is picked up then.
const DEFAULT_RECENT_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_WATCHED_SESSIONS = 40;
const DEFAULT_RESCAN_INTERVAL_MS = 30_000;

export type SubagentsUpdatedEvent = {
  kind: 'subagents_updated';
  providerSessionId: string;
  /** App session id, when the sessions DB already knows this provider session. */
  sessionId?: string;
  agentId: string;
  lastActivityAt: string;
  /** False once its transcript shows that the agent is done. */
  isRunning: boolean;
};

export type SubagentsWatcherOptions = {
  broadcast?: (payload: string) => void;
  resolveSessionId?: (providerSessionId: string) => string | undefined;
  throttleMs?: number;
  pollIntervalMs?: number;
  recentSessionMaxAgeMs?: number;
  maxWatchedSessions?: number;
  rescanIntervalMs?: number;
};

type ThrottleState = { lastEmitAt: number; trailingTimer: NodeJS.Timeout | null };

let watcher: FSWatcher | null = null;
let rescanTimer: NodeJS.Timeout | null = null;
const throttleStates = new Map<string, ThrottleState>();

/**
 * `<root>/<project>/<sessionId>/subagents` of the sessions whose transcript
 * (`<root>/<project>/<sessionId>.jsonl`) was written within `maxAgeMs`,
 * newest first, at most `maxSessions`. Missing or unreadable folders are skipped.
 */
export async function findRecentSubagentDirs(
  rootPath: string,
  { maxAgeMs, maxSessions, now = Date.now() }: { maxAgeMs: number; maxSessions: number; now?: number },
): Promise<string[]> {
  const sessions: Array<{ dir: string; mtimeMs: number }> = [];
  let projects: string[] = [];
  try {
    projects = await fsPromises.readdir(rootPath);
  } catch {
    return [];
  }
  for (const project of projects) {
    let entries: string[] = [];
    try {
      entries = await fsPromises.readdir(path.join(rootPath, project));
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.endsWith('.jsonl')) continue;
      try {
        const stats = await fsPromises.stat(path.join(rootPath, project, entry));
        if (now - stats.mtimeMs <= maxAgeMs) {
          sessions.push({ dir: path.join(rootPath, project, entry.slice(0, -'.jsonl'.length), 'subagents'), mtimeMs: stats.mtimeMs });
        }
      } catch {
        // Gone between readdir and stat.
      }
    }
  }
  return sessions
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, maxSessions)
    .map((session) => session.dir);
}

/**
 * Whether a subagent of the Claude session `providerSessionId` wrote its
 * transcript in the last `withinMs`: a background subagent can run long
 * after the main turn's Stop. Synchronous, for the once-a-minute check of a
 * detached terminal; a missing folder is simply false.
 */
export function hasRecentSubagentWrite(
  rootPath: string,
  providerSessionId: string,
  { withinMs, now = Date.now() }: { withinMs: number; now?: number },
): boolean {
  if (!providerSessionId) return false;
  let projects: string[] = [];
  try {
    projects = fs.readdirSync(rootPath);
  } catch {
    return false;
  }
  for (const project of projects) {
    const dir = path.join(rootPath, project, providerSessionId, 'subagents');
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!SUBAGENT_FILE_PATTERN.test(entry)) continue;
      try {
        if (now - fs.statSync(path.join(dir, entry)).mtimeMs <= withinMs) return true;
      } catch {
        // Gone between readdir and stat.
      }
    }
  }
  return false;
}

/**
 * Layout under the root: <project>/<providerSessionId>/subagents/agent-<id>.jsonl.
 * Everything else (session transcripts, tool-results, ...) is ignored so the
 * watcher never polls files it does not care about.
 */
function createSubagentsIgnoredMatcher(
  rootPath: string,
  recentSessionIds?: ReadonlySet<string>,
): (watchedPath: string) => boolean {
  return (watchedPath) => {
    const relative = path.relative(rootPath, watchedPath);
    if (!relative) return false;
    const segments = relative.split(path.sep);
    if (segments.length > 4) return true;
    if (segments.length === 2 && segments[1].endsWith('.jsonl')) return true;
    // Only the folders of recent sessions are polled.
    if (recentSessionIds && segments.length >= 2 && !recentSessionIds.has(segments[1])) return true;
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
  rootPath: string = path.join(resolveClaudeConfigDir(), 'projects'),
  options: SubagentsWatcherOptions = {},
): Promise<void> {
  await closeSubagentsWatcher();

  const broadcast = options.broadcast ?? ((payload: string) => broadcastToConnectedClients(payload));
  const resolveSessionId = options.resolveSessionId ?? defaultResolveSessionId;
  const throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const recentSessionMaxAgeMs = options.recentSessionMaxAgeMs ?? DEFAULT_RECENT_SESSION_MAX_AGE_MS;
  const maxWatchedSessions = options.maxWatchedSessions ?? DEFAULT_MAX_WATCHED_SESSIONS;
  const rescanIntervalMs = options.rescanIntervalMs ?? DEFAULT_RESCAN_INTERVAL_MS;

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
        isRunning: await readSubagentIsRunning(filePath),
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
  // The project folders that hold a recent session are watched, and inside
  // them only those sessions: a session's folder, and its subagents folder,
  // are often created by its first subagent, after the watch began.
  const recentSessionIds = new Set<string>();
  const ignored = createSubagentsIgnoredMatcher(rootPath, recentSessionIds);
  const current = chokidar
    .watch([], {
      ignored,
      ignoreInitial: true,
      followSymlinks: false,
      depth: 2,
      usePolling: true,
      interval: pollIntervalMs,
      binaryInterval: pollIntervalMs,
    })
    .on('add', onFileEvent)
    .on('change', onFileEvent)
    .on('error', (error) => console.error('Subagents watcher error:', error));
  watcher = current;

  // Project folder -> the recent sessions in it, as last watched.
  let watchedProjects = new Map<string, string>();
  const rescan = async (): Promise<void> => {
    const dirs = await findRecentSubagentDirs(rootPath, {
      maxAgeMs: recentSessionMaxAgeMs,
      maxSessions: maxWatchedSessions,
    });
    if (watcher !== current) return;
    const sessionsByProject = new Map<string, string[]>();
    for (const dir of dirs) {
      const [project, sessionId] = path.relative(rootPath, dir).split(path.sep);
      const projectDir = path.join(rootPath, project);
      sessionsByProject.set(projectDir, [...(sessionsByProject.get(projectDir) ?? []), sessionId]);
    }
    const next = new Map([...sessionsByProject].map(([projectDir, ids]) => [projectDir, ids.sort().join(',')]));
    recentSessionIds.clear();
    for (const ids of sessionsByProject.values()) ids.forEach((id) => recentSessionIds.add(id));
    // A project whose recent sessions changed is watched again, so the
    // filter above is applied to its folders anew.
    const stale = [...watchedProjects].filter(([projectDir, ids]) => next.get(projectDir) !== ids).map(([projectDir]) => projectDir);
    const fresh = [...next].filter(([projectDir, ids]) => watchedProjects.get(projectDir) !== ids).map(([projectDir]) => projectDir);
    if (stale.length > 0) current.unwatch(stale);
    if (fresh.length > 0) current.add(fresh);
    watchedProjects = next;
  };
  await rescan();
  rescanTimer = setInterval(() => {
    rescan().catch((error) => console.error('Subagents watcher rescan failed:', error));
  }, rescanIntervalMs);
  rescanTimer.unref?.();
}

export async function closeSubagentsWatcher(): Promise<void> {
  if (rescanTimer) {
    clearInterval(rescanTimer);
    rescanTimer = null;
  }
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
