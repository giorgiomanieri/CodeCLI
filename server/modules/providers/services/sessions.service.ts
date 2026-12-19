import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { projectsDb, sessionPinsDb, sessionsDb } from '@/modules/database/index.js';
import { broadcastSessionUpserted, chatRunRegistry } from '@/modules/websocket/index.js';
import { providerRegistry } from '@/modules/providers/provider.registry.js';
import { listRunningTerminalShells } from '@/modules/providers/services/claude-background-shells.service.js';
import { listBusyClaudeCliSessions } from '@/modules/providers/services/claude-cli-liveness.service.js';
import { readCodexRolloutStatus } from '@/modules/providers/services/session-model.service.js';
import {
  listClaudeSubagents,
  readClaudeSubagentMessages,
  type SubagentSummary,
} from '@/modules/providers/list/claude/claude-subagents.service.js';
import { providerCapabilitiesService } from '@/modules/providers/services/provider-capabilities.service.js';
import { sessionHistoryCache } from '@/modules/providers/services/session-history-cache.service.js';
import type {
  BackgroundTaskSummary,
  ClearedContextSegment,
  FetchHistoryOptions,
  FetchHistoryResult,
  LLMProvider,
  NormalizedMessage,
  WorkflowAgentActivity,
} from '@/shared/index.js';
import { AppError, createNormalizedMessage, sliceTailPage } from '@/shared/index.js';

/**
 * One session the running-sessions poll reports as busy.
 *
 * A chat run in progress is listed as before. A session whose turn has ended
 * but whose background tasks are still outstanding is listed with
 * `background: true` and `canInterrupt: false`: the composer stays usable
 * (the runtime accepts a new turn while the work runs) and there is no run to
 * abort — a task is stopped by id through `chat.stop-task` instead. `tasks`
 * rides along on both kinds whenever the session has any.
 *
 * A turn driven outside CodeCLI — the Claude CLI in the Shell view, or a
 * terminal the user opened themselves — is listed the same way, with
 * `canInterrupt: false` because there is no run here to abort, and a
 * `statusText` saying where the work is happening.
 */
type RunningSessionEntry = {
  sessionId: string;
  provider: LLMProvider;
  startedAt: number;
  lastSeq: number;
  background?: true;
  canInterrupt?: false;
  statusText?: string;
  tasks?: BackgroundTaskSummary[];
};

/** How many of the latest active sessions the running-sessions poll reads for Codex turns run outside CodeCLI. */
const CODEX_SESSIONS_SCANNED = 40;

type CreateAppSessionResult = {
  sessionId: string;
  provider: LLMProvider;
  projectPath: string;
  sessionName: string;
};

type ArchivedSessionListItem = {
  sessionId: string;
  provider: LLMProvider;
  projectId: string | null;
  projectPath: string | null;
  projectDisplayName: string;
  sessionTitle: string;
  createdAt: string | null;
  updatedAt: string | null;
  lastActivity: string | null;
  isProjectArchived: boolean;
};

type RecentSessionListItem = Pick<
  ArchivedSessionListItem,
  'sessionId' | 'provider' | 'projectId' | 'projectDisplayName' | 'sessionTitle' | 'createdAt' | 'lastActivity'
>;

type PinnedSessionListItem = RecentSessionListItem & {
  forkedFromSessionId: string | null;
  forkAncestors: ReturnType<typeof sessionsDb.getForkAncestors>;
};

type RecentSessionsPage = {
  conversations: RecentSessionListItem[];
  total: number;
  hasMore: boolean;
};

type SessionDetails = {
  /** Canonical app-facing session id (may differ from the looked-up id when a provider-native id was given). */
  sessionId: string;
  provider: LLMProvider;
  summary: string;
  createdAt: string | null;
  updatedAt: string | null;
  lastActivity: string | null;
  isArchived: boolean;
  project: {
    projectId: string;
    path: string;
    fullPath: string;
    displayName: string;
    isStarred: boolean;
    isArchived: boolean;
  } | null;
};

const MAX_CLOUDCLI_SESSION_NAME_WORDS = 4;

function buildCloudCliSessionName(initialMessage: string): string {
  const words = initialMessage.trim().split(/\s+/).filter(Boolean);
  return words.slice(0, MAX_CLOUDCLI_SESSION_NAME_WORDS).join(' ') || 'Untitled Session';
}

/**
 * Removes one file if it exists.
 */
async function removeFileIfExists(filePath: string): Promise<boolean> {
  try {
    await fsp.unlink(filePath);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

/**
 * Archive rows need a stable project label even when the owning project is not
 * part of the active sidebar payload. This lightweight resolver keeps the
 * archive API self-contained while still matching the project's stored display
 * name when one exists.
 */
function resolveProjectDisplayName(
  projectPath: string | null,
  customProjectName: string | null | undefined,
): string {
  const trimmedCustomName = typeof customProjectName === 'string' ? customProjectName.trim() : '';
  if (trimmedCustomName.length > 0) {
    return trimmedCustomName;
  }

  if (!projectPath) {
    return 'Unknown Project';
  }

  return path.basename(projectPath) || projectPath;
}

/**
 * Application service for provider-backed session message operations.
 *
 * Callers pass a provider id and this service resolves the concrete provider
 * class, keeping normalization/history call sites decoupled from implementation
 * file layout.
 */
/**
 * Reads one earlier part of a conversation — a provider transcript the
 * session's context was cleared off — as the rows shown above the marker.
 *
 * The part never changes again, so it is cached under a key of its own next
 * to the session's live transcript. Its rows lose their transcript anchors:
 * an anchor is what "edit this message" and "fork from here" address, and
 * neither can reach a transcript the session no longer runs on.
 */
/**
 * Checks that a session's context can be cleared now and indexes its
 * transcript first, for clearSessionContext and switchSessionAgent.
 *
 * Refused for a provider that cannot clear, and while the session is working:
 * a turn or background task still writing to the old transcript would be
 * answering into a context the user has already left.
 */
async function readySessionForContextClear(session: NonNullable<ReturnType<typeof sessionsDb.getSessionById>>): Promise<void> {
  const sessionId = session.session_id;
  const provider = session.provider as LLMProvider;
  if (!providerCapabilitiesService.getProviderCapabilities(provider)?.supportsContextClearing) {
    throw new AppError(`Context cannot be cleared for provider "${provider}".`, {
      code: 'CONTEXT_CLEAR_NOT_SUPPORTED',
      params: { provider },
      statusCode: 409,
    });
  }

  const hasBackgroundWork = (providerRegistry.resolveProvider(provider).runtime.listBackgroundWork?.() ?? [])
    .some((entry) => entry.sessionId === sessionId);
  if (chatRunRegistry.isProcessing(sessionId) || hasBackgroundWork) {
    throw new AppError('Wait for the session to finish, or stop it, before clearing its context.', {
      code: 'SESSION_BUSY',
      statusCode: 409,
    });
  }

  // A session cleared seconds after a turn may not have been indexed yet,
  // and the transcript path is what the earlier conversation is read back
  // through. Index what was written since the session began, so the path is
  // on the row before the row lets go of it. Best effort: the indexer also
  // records the path when it meets the file later.
  if (session.provider_session_id && !session.jsonl_path) {
    try {
      await providerRegistry.resolveProvider(provider).sessionSynchronizer
        .synchronize(new Date(session.created_at));
    } catch (error) {
      console.warn(`[Sessions] Could not index session ${sessionId} before clearing its context:`, error);
    }
  }
}

/**
 * The handoff a session moved to another agent carries when the agent it left
 * could not write one: it sends the new agent to read that agent's transcript.
 * Used by switchSessionAgent.
 */
function buildTranscriptHandoff(fromProvider: LLMProvider, transcriptPath: string | null): string {
  const intro = `The previous agent (${fromProvider}) could not write a handoff for this conversation, for example because it ran out of tokens.`;
  if (!transcriptPath) {
    return `${intro} Its transcript could not be located, so ask the user what the conversation was about before going on.`;
  }
  return [
    intro,
    `Before answering the message below, read the transcript of the conversation so far: ${transcriptPath}`,
    'It is a JSONL file, one event per line; the user and assistant messages carry the conversation, tool calls and their output show what was done. It can be long: read the end first, then go back as far as you need.',
    'From it, work out the goal, where things stand, the decisions taken, the files involved and what is left to do, then answer the message below.',
  ].join('\n');
}

/**
 * How many messages each cleared part of a session reads as, with the file it
 * was counted from: a part whose file is unchanged is not read to know it.
 * Keyed by app session id and provider session id. Holds numbers only.
 */
const clearedSegmentLengths = new Map<string, { jsonlPath: string; mtimeMs: number; size: number; count: number }>();
const MAX_CLEARED_SEGMENT_LENGTHS = 2000;
const clearedSegmentKey = (sessionId: string, segment: ClearedContextSegment) => `${sessionId}|${segment.providerSessionId}`;

async function clearedSegmentFile(segment: ClearedContextSegment): Promise<{ mtimeMs: number; size: number } | null> {
  if (!segment.jsonlPath) return null;
  try {
    const stat = await fsp.stat(segment.jsonlPath);
    return stat.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : null;
  } catch {
    return null;
  }
}

async function knownClearedSegmentLength(sessionId: string, segment: ClearedContextSegment): Promise<number | null> {
  const known = clearedSegmentLengths.get(clearedSegmentKey(sessionId, segment));
  if (!known || known.jsonlPath !== segment.jsonlPath) return null;
  const current = await clearedSegmentFile(segment);
  return current && current.mtimeMs === known.mtimeMs && current.size === known.size ? known.count : null;
}

async function rememberClearedSegmentLength(sessionId: string, segment: ClearedContextSegment, count: number): Promise<void> {
  const current = await clearedSegmentFile(segment);
  if (!current || !segment.jsonlPath) return;
  const key = clearedSegmentKey(sessionId, segment);
  clearedSegmentLengths.delete(key);
  clearedSegmentLengths.set(key, { jsonlPath: segment.jsonlPath, ...current, count });
  if (clearedSegmentLengths.size > MAX_CLEARED_SEGMENT_LENGTHS) {
    clearedSegmentLengths.delete(clearedSegmentLengths.keys().next().value!);
  }
}

async function readClearedContextSegment(
  sessionId: string,
  provider: LLMProvider,
  projectPath: string,
  segment: ClearedContextSegment,
): Promise<NormalizedMessage[]> {
  const providerSessions = providerRegistry.resolveProvider(provider).sessions;
  const loadFull = () => providerSessions.fetchHistory(sessionId, {
    limit: null,
    offset: 0,
    projectPath,
    providerSessionId: segment.providerSessionId,
    transcriptPath: segment.jsonlPath ?? undefined,
  });

  // A reader that parses a per-session file cannot find this part without its
  // path — it would fall back to the session's current transcript and read
  // the wrong conversation. The path is missing only for a session cleared
  // before the indexer saw its file, and only until the indexer does.
  const readsTranscriptFile = provider === 'claude' || provider === 'codex';
  const full = readsTranscriptFile && !segment.jsonlPath
    ? null
    : await sessionHistoryCache.getFullHistory({
      sessionId: `${sessionId}\u0000${segment.providerSessionId}`,
      transcriptPath: segment.jsonlPath,
      loadFull,
    }) ?? await loadFull();

  const messages: NormalizedMessage[] = (full?.messages ?? [])
    .map((message) => ({ ...message, transcriptAnchorId: undefined }));
  messages.push(createNormalizedMessage({
    // Stable across reads, so the client can tell it already has this row.
    id: `context_cleared_${segment.providerSessionId}`,
    sessionId,
    timestamp: segment.clearedAt,
    provider,
    kind: 'text',
    role: 'assistant',
    content: 'Context cleared',
    contextCleared: true,
  }));
  return messages;
}

/**
 * Reads a page of the transcript a session is running on now — its whole
 * history, unless its context was cleared, in which case only what has run
 * since the last clear.
 */
async function readCurrentContextHistory(
  session: { session_id: string; provider: string; provider_session_id: string | null; project_path: string | null; jsonl_path: string | null },
  requestedLimit: number | null,
  requestedOffset: number,
): Promise<FetchHistoryResult> {
  const sessionId = session.session_id;

  // App-created sessions that never produced a provider transcript yet
  // (e.g. first message still streaming) simply have no history.
  if (!session.provider_session_id) {
    return {
      messages: [],
      total: 0,
      hasMore: false,
      offset: requestedOffset,
      limit: requestedLimit,
    };
  }

  const provider = session.provider as LLMProvider;
  const providerSessions = providerRegistry.resolveProvider(provider).sessions;
  const providerSessionId = session.provider_session_id;
  const projectPath = session.project_path ?? '';

  // Claude and Codex history readers parse `jsonl_path` itself, so a page
  // can be sliced from the stat-validated full-transcript cache instead of
  // re-parsing the whole file per request. Cursor and OpenCode read their
  // messages from elsewhere (store.db / shared SQLite), so that file's stat
  // says nothing about their history — they stay on the direct path.
  const transcriptPath = provider === 'claude' || provider === 'codex'
    ? session.jsonl_path
    : null;
  const fullHistory = await sessionHistoryCache.getFullHistory({
    sessionId,
    transcriptPath,
    loadFull: () => providerSessions.fetchHistory(sessionId, {
      limit: null,
      offset: 0,
      projectPath,
      providerSessionId,
    }),
  });

  let result: FetchHistoryResult;
  if (fullHistory) {
    // Providers slice with this same helper, so a cached page is identical
    // to what a direct `(limit, offset)` read would have returned.
    const { page, hasMore } = sliceTailPage(fullHistory.messages, requestedLimit, Math.max(0, requestedOffset));
    result = {
      ...fullHistory,
      messages: page,
      hasMore,
      offset: requestedOffset,
      limit: requestedLimit,
    };
  } else {
    result = await providerSessions.fetchHistory(sessionId, {
      limit: requestedLimit,
      offset: requestedOffset,
      projectPath,
      providerSessionId,
    });
  }

  return {
    ...result,
    messages: result.messages.map((message) => ({
      ...message,
      sessionId,
    })),
  };
}

/** Where a Claude session's subagent transcripts live, or null for other providers and sessions not yet started. */
function resolveClaudeSubagentTarget(sessionId: string): { projectDir: string; providerSessionId: string } | null {
  const session = sessionsDb.getSessionById(sessionId);
  if (!session) {
    throw new AppError(`Session "${sessionId}" was not found.`, {
      code: 'SESSION_NOT_FOUND',
      statusCode: 404,
    });
  }
  if (session.provider !== 'claude' || !session.jsonl_path || !session.provider_session_id) {
    return null;
  }
  return { projectDir: path.dirname(session.jsonl_path), providerSessionId: session.provider_session_id };
}

export const sessionsService = {
  /**
   * Lists provider ids that can load session history and normalize live messages.
   */
  listProviderIds(): LLMProvider[] {
    return providerRegistry.listProviders().map((provider) => provider.id);
  },

  /**
   * Returns app-facing ids for provider runs that are currently processing,
   * plus every session whose background work outlived its turn.
   *
   * This is intentionally status-only: callers that only need sidebar activity
   * indicators should not attach to chat streams or request replayed messages.
   */
  async listRunningSessions(): Promise<RunningSessionEntry[]> {
    const entries: RunningSessionEntry[] = chatRunRegistry.listRunningRuns();
    const runningById = new Map(entries.map((entry) => [entry.sessionId, entry]));

    for (const provider of providerRegistry.listProviders()) {
      for (const { sessionId, tasks } of provider.runtime.listBackgroundWork?.() ?? []) {
        const running = runningById.get(sessionId);
        if (running) {
          running.tasks = tasks;
          continue;
        }
        entries.push({
          sessionId,
          provider: provider.id,
          startedAt: Math.min(...tasks.map((task) => task.startedAt)),
          // The completed run stays in the registry for a while, and a client
          // that subscribes with its lastSeq replays the tail it missed.
          lastSeq: chatRunRegistry.getRun(sessionId)?.lastSeq ?? 0,
          background: true,
          canInterrupt: false,
          tasks,
        });
        // Its CLI process is in the registry read below too.
        runningById.set(sessionId, entries[entries.length - 1]);
      }
    }

    // The chat-run registry only knows about turns CodeCLI drives itself, so
    // without this a session working under the Claude CLI — including one
    // CodeCLI spawned for its own Shell view — looks idle. A session already
    // listed above keeps its richer entry.
    for (const live of await listBusyClaudeCliSessions()) {
      const session = sessionsDb.getSessionByProviderSessionId(live.providerSessionId);
      if (!session || runningById.has(session.session_id)) {
        continue;
      }

      // Its turn is over and a command it launched still runs.
      const tasks = live.work === 'shell' ? await listRunningTerminalShells(session.jsonl_path, live.startedAt) : null;

      entries.push({
        sessionId: session.session_id,
        provider: session.provider as LLMProvider,
        startedAt: tasks?.length ? Math.min(...tasks.map((task) => task.startedAt)) : live.startedAt,
        ...(tasks ? { background: true as const, tasks } : {}),
        lastSeq: chatRunRegistry.getRun(session.session_id)?.lastSeq ?? 0,
        // There is no run here to abort: the turn belongs to a CLI process
        // CodeCLI does not own, so it can be reported but not interrupted.
        canInterrupt: false,
      });
      runningById.set(session.session_id, entries[entries.length - 1]);
    }

    // Codex run outside CodeCLI (`codex` in a terminal) has no chat run here
    // either: its rollout says whether a turn is under way. Only the sessions
    // most recently active are read, since a working one is among them.
    for (const session of sessionsDb.getRecentSessionsPage(CODEX_SESSIONS_SCANNED, 0).sessions) {
      if (session.provider !== 'codex' || runningById.has(session.session_id)) continue;
      const status = await readCodexRolloutStatus(session.jsonl_path);
      if (!status.busy) continue;
      entries.push({
        sessionId: session.session_id,
        provider: 'codex',
        startedAt: status.startedAt ?? Date.now(),
        lastSeq: chatRunRegistry.getRun(session.session_id)?.lastSeq ?? 0,
        // The turn belongs to a Codex process CodeCLI does not own.
        canInterrupt: false,
      });
      runningById.set(session.session_id, entries[entries.length - 1]);
    }

    return entries;
  },

  /**
   * Returns the active conversation feed in true global activity order.
   */
  listRecentSessions(limit: number, offset: number): RecentSessionsPage {
    const page = sessionsDb.getRecentSessionsPage(limit, offset);
    const projectCache = new Map<string, ReturnType<typeof projectsDb.getProjectPath>>();
    const conversations = page.sessions.map((session) => {
      const projectPath = session.project_path?.trim() ? session.project_path : null;
      let project = null;

      if (projectPath) {
        if (!projectCache.has(projectPath)) {
          projectCache.set(projectPath, projectsDb.getProjectPath(projectPath));
        }
        project = projectCache.get(projectPath) ?? null;
      }

      return {
        sessionId: session.session_id,
        provider: session.provider as LLMProvider,
        projectId: project?.project_id ?? null,
        projectDisplayName: resolveProjectDisplayName(projectPath, project?.custom_project_name),
        sessionTitle: session.custom_name?.trim() || session.session_id,
        createdAt: session.created_at ?? null,
        lastActivity: session.updated_at ?? session.created_at ?? null,
      };
    });

    return {
      conversations,
      total: page.total,
      hasMore: offset + conversations.length < page.total,
    };
  },

  /** The sidebar's Projects and Conversations views use the same per-user pin list. */
  listPinnedSessions(userId: number): PinnedSessionListItem[] {
    return sessionPinsDb.list(userId).map((session) => {
      const toIso = (timestamp: string | null) => (timestamp && /^\d{4}-\d{2}-\d{2} \d{2}:/.test(timestamp)
        ? `${timestamp.replace(' ', 'T')}Z`
        : timestamp);
      return {
        sessionId: session.session_id,
        provider: session.provider,
        projectId: session.project_id,
        projectDisplayName: resolveProjectDisplayName(session.project_path, session.custom_project_name),
        sessionTitle: session.custom_name?.trim() || session.session_id,
        createdAt: toIso(session.created_at),
        lastActivity: toIso(session.last_activity),
        forkedFromSessionId: session.forked_from_session_id,
        forkAncestors: session.forked_from_session_id ? sessionsDb.getForkAncestors(session.session_id) : [],
      };
    });
  },

  /** Pinning is idempotent and never changes session activity or project starring. */
  setSessionPinned(userId: number, sessionId: string, isPinned: boolean): PinnedSessionListItem[] {
    if (isPinned) {
      const session = sessionsDb.getSessionById(sessionId);
      if (!session) {
        throw new AppError('Session was not found.', { code: 'SESSION_NOT_FOUND', statusCode: 404 });
      }
      const project = session.project_path ? projectsDb.getProjectPath(session.project_path) : null;
      if (session.isArchived || project?.isArchived) {
        throw new AppError('Restore the archived session or project before pinning.', {
          code: 'SESSION_ARCHIVED', statusCode: 409,
        });
      }
    }
    sessionPinsDb.setPinned(userId, sessionId, isPinned);
    return this.listPinnedSessions(userId);
  },

  /**
   * Resolves the provider-native session id a runtime needs for resume.
   *
   * Callers hand provider runtimes the stable app session id; the provider
   * CLIs/SDKs only understand their own native id, which lives on the session
   * row. Ids without a row are assumed to be provider-native already (direct
   * API callers that reference sessions the watcher has not indexed yet).
   */
  resolveProviderSessionId(sessionId: string | null | undefined): string | null {
    if (!sessionId) {
      return null;
    }

    const session = sessionsDb.getSessionById(sessionId);
    return session ? session.provider_session_id : sessionId;
  },

  /**
   * Normalizes one provider-native event into frontend session message events.
   */
  normalizeMessage(
    providerName: string,
    raw: unknown,
    sessionId: string | null,
  ): NormalizedMessage[] {
    return providerRegistry.resolveProvider(providerName).sessions.normalizeMessage(raw, sessionId);
  },

  /**
   * Allocates a stable app-facing session id before any provider run happens.
   *
   * This is the entry point of the session gateway: the frontend calls this
   * (via `POST /api/providers/sessions`) when the user starts a brand-new
   * chat, navigates to the returned id immediately, and the id never changes
   * for the lifetime of the conversation. The provider-native id is mapped to
   * this row later, when the provider runtime announces it mid-run. Its title
   * comes directly from the first visible CodeCLI message and is limited to
   * four whole words before any provider-owned storage exists.
   */
  createAppSession(
    provider: LLMProvider,
    projectPath: string,
    initialMessage: string,
  ): CreateAppSessionResult {
    const normalizedProjectPath = projectPath.trim();
    if (!normalizedProjectPath) {
      throw new AppError('projectPath is required.', {
        code: 'PROJECT_PATH_REQUIRED',
        statusCode: 400,
      });
    }

    const sessionId = randomUUID();
    const sessionName = buildCloudCliSessionName(initialMessage);
    sessionsDb.createAppSession(sessionId, provider, normalizedProjectPath, sessionName);

    return {
      sessionId,
      provider,
      projectPath: normalizedProjectPath,
      sessionName,
    };
  },

  /**
   * Creates the app row of a new Claude Code session that will run as `claude`
   * in the Shell, with the Claude session id chosen here first.
   *
   * The Shell launches `claude --session-id <providerSessionId>` for this row
   * while no transcript exists, so the transcript Claude writes is matched to
   * this same row and the terminal key (project + app id) never changes.
   */
  createTerminalSession(projectPath: string): { sessionId: string; providerSessionId: string } {
    const normalizedProjectPath = projectPath.trim();
    if (!normalizedProjectPath) {
      throw new AppError('projectPath is required.', {
        code: 'PROJECT_PATH_REQUIRED',
        statusCode: 400,
      });
    }

    const sessionId = randomUUID();
    const providerSessionId = randomUUID();
    sessionsDb.createAppSession(sessionId, 'claude', normalizedProjectPath, undefined, providerSessionId);

    return { sessionId, providerSessionId };
  },

  /**
   * Branches a session into an independent one containing its conversation up
   * to `upToAnchorId` (the whole thing when omitted).
   *
   * The source is left completely untouched — this is the "try two approaches"
   * action, not a destructive one.
   */
  async forkSessionById(
    sessionId: string,
    options: { upToAnchorId?: string; title?: string } = {},
  ): Promise<CreateAppSessionResult> {
    const source = sessionsDb.getSessionById(sessionId);
    if (!source) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    const provider = source.provider as LLMProvider;
    const fork = providerRegistry.resolveProvider(provider).fork;
    if (!fork) {
      throw new AppError(`Sessions cannot be forked for provider "${provider}".`, {
        code: 'FORK_NOT_SUPPORTED',
        params: { provider },
        statusCode: 409,
      });
    }

    // A session that has never run has no transcript to copy, so there is
    // nothing a fork of it could resume from.
    if (!source.provider_session_id || !source.jsonl_path) {
      throw new AppError('This session has not produced a transcript yet.', {
        code: 'FORK_SOURCE_NOT_READY',
        statusCode: 409,
      });
    }

    const sessionName = options.title?.trim()
      || `${source.custom_name?.trim() || 'Session'} (fork)`;

    const forked = await fork.forkSession({
      providerSessionId: source.provider_session_id,
      jsonlPath: source.jsonl_path,
      projectPath: source.project_path ?? '',
      upToAnchorId: options.upToAnchorId,
      title: sessionName,
    });

    const forkSessionId = randomUUID();
    sessionsDb.createForkedSession({
      sessionId: forkSessionId,
      provider,
      projectPath: source.project_path ?? '',
      customName: sessionName,
      providerSessionId: forked.providerSessionId,
      jsonlPath: forked.jsonlPath,
      forkedFromSessionId: sessionId,
      // A fork that silently dropped to the catalog default would answer
      // differently from the conversation it was branched from.
      model: source.model,
      effort: source.effort,
      permissionMode: source.permission_mode,
    });

    await broadcastSessionUpserted(forkSessionId);

    return {
      sessionId: forkSessionId,
      provider,
      projectPath: source.project_path ?? '',
      sessionName,
    };
  },

  /**
   * Resolves the provider-native id only for an explicit user copy action.
   * Normal session payloads continue to expose only the stable app id.
   */
  getProviderSessionId(sessionId: string): string {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    if (!session.provider_session_id) {
      throw new AppError('This session ID is not available yet.', {
        code: 'PROVIDER_SESSION_ID_NOT_AVAILABLE',
        statusCode: 409,
      });
    }

    return session.provider_session_id;
  },

  /**
   * Fetches persisted history by app session id.
   *
   * Provider and provider-specific lookup hints are resolved from the indexed
   * session metadata in the database. The provider adapter receives the
   * provider-native session id (the one written into transcripts on disk),
   * and every returned message is remapped back to the app session id so
   * provider ids never reach the frontend.
   */
  /**
   * Resolves where a conversation must resume from so that one already-sent
   * message, and everything after it, is replaced.
   *
   * Returns `null` when the provider cannot do this at all, which is how the
   * chat gateway knows to refuse the request rather than silently sending the
   * edit as a new message at the end of the conversation.
   */
  async resolveEditAnchor(
    sessionId: string,
    anchorId: string,
  ): Promise<{ found: boolean; resumeThroughId: string | null } | null> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    const sessions = providerRegistry.resolveProvider(session.provider as LLMProvider).sessions;
    if (!sessions.resolveEditAnchor) {
      return null;
    }

    return sessions.resolveEditAnchor(sessionId, anchorId);
  },

  /**
   * Whether editing a message on this session's provider means rewinding it on
   * disk first, rather than handing the anchor to the runtime as a resume
   * option.
   *
   * Answering this without doing anything is the point: the rewind moves the
   * session onto a different provider transcript and cannot be undone, so the
   * gateway has to know which shape the run takes before it commits to one.
   */
  providerRewindsForEdit(sessionId: string): boolean {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    return Boolean(providerRegistry.resolveProvider(session.provider as LLMProvider).sessions.rewindSession);
  },

  /**
   * Rewinds a session on disk so `keepThroughId` is the last row it holds.
   *
   * Only call this once the run is admitted — see `providerRewindsForEdit`.
   */
  async rewindSessionForEdit(sessionId: string, keepThroughId: string | null): Promise<void> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    const sessions = providerRegistry.resolveProvider(session.provider as LLMProvider).sessions;
    await sessions.rewindSession?.(sessionId, keepThroughId);
  },

  /**
   * Clears a session's context. The session keeps its id, its name and its
   * whole visible history; the next message starts a new provider session, so
   * the model reads none of what came before.
   *
   * `cleared` is false when there was nothing to clear — the session has not
   * run since it was created or last cleared. Refused while the session is
   * working: a turn or background task still writing to the old transcript
   * would be answering into a context the user has already left.
   */
  async clearSessionContext(sessionId: string): Promise<{ sessionId: string; cleared: boolean }> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    await readySessionForContextClear(session);

    const cleared = sessionsDb.clearProviderSessionContext(sessionId);
    if (cleared) {
      // The cached transcript is the one the session just left.
      sessionHistoryCache.invalidate(sessionId);
      await broadcastSessionUpserted(sessionId);
    }

    return { sessionId, cleared };
  },

  /**
   * Moves a session to another agent, keeping its id, its name and its whole
   * visible history. Its context is cleared, so the new agent reads none of
   * the conversation; `handoff`, written by the agent it leaves, is kept
   * instead and put in front of the session's next prompt (dispatchRun in the
   * websocket module). A null handoff keeps one an earlier move left unsent.
   * With `handoffFromTranscript` (the agent it leaves could not write one, as
   * when its tokens ran out) the handoff points the new agent at the
   * transcript it leaves behind, so the new agent reads it and catches up.
   *
   * Used by chat's model menu when a model of another agent is picked.
   */
  async switchSessionAgent(
    sessionId: string,
    input: { provider: LLMProvider; model: string; handoff: string | null; handoffFromTranscript?: boolean },
  ): Promise<{ sessionId: string; provider: LLMProvider; model: string; hasHandoff: boolean }> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    const fromProvider = session.provider as LLMProvider;
    if (fromProvider === input.provider) {
      throw new AppError(`The session already runs on "${input.provider}".`, {
        code: 'SESSION_ALREADY_ON_PROVIDER',
        statusCode: 409,
      });
    }
    // Throws for a provider this server does not run.
    providerRegistry.resolveProvider(input.provider);

    // A session that never ran has no context to clear, and its provider
    // needs no clearing support to be left.
    if (session.provider_session_id) {
      await readySessionForContextClear(session);
    } else if (chatRunRegistry.isProcessing(sessionId)) {
      throw new AppError('Wait for the session to finish, or stop it, before clearing its context.', {
        code: 'SESSION_BUSY',
        statusCode: 409,
      });
    }

    // Read after the indexing above, which may have just found the file.
    const leftTranscriptPath = sessionsDb.getSessionById(sessionId)?.jsonl_path ?? null;
    sessionsDb.moveSessionToProvider(sessionId, input.provider, input.model);
    const handoff = input.handoff
      ?? (input.handoffFromTranscript ? buildTranscriptHandoff(fromProvider, leftTranscriptPath) : null);
    if (handoff) {
      sessionsDb.setPendingHandoff(sessionId, fromProvider, handoff);
    }
    sessionHistoryCache.invalidate(sessionId);
    await broadcastSessionUpserted(sessionId);

    return {
      sessionId,
      provider: input.provider,
      model: input.model,
      hasHandoff: sessionsDb.getPendingHandoff(sessionId) !== null,
    };
  },

  async fetchHistory(
    sessionId: string,
    options: Pick<FetchHistoryOptions, 'limit' | 'offset'> = {},
  ): Promise<FetchHistoryResult> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    const provider = session.provider as LLMProvider;
    const projectPath = session.project_path ?? '';
    const requestedLimit = options.limit ?? null;
    const requestedOffset = options.offset ?? 0;

    // A session whose context was cleared reads as one conversation: every
    // earlier part, each closed by its marker, then whatever has run since.
    const clearedSegments = sessionsDb.getClearedContextSegments(sessionId);
    if (clearedSegments.length > 0) {
      const readSegment = (segment: ClearedContextSegment) =>
        // A session moved to another agent has parts written by each.
        readClearedContextSegment(sessionId, (segment.provider || provider) as LLMProvider, projectPath, segment);

      // Nothing has run since the last clear until the next run announces its
      // provider session, and an explicit null usage says so — leaving it out
      // would let the client keep showing the cleared context's numbers.
      let tokenUsage: unknown = null;
      let currentMessages: NormalizedMessage[] = [];
      if (session.provider_session_id) {
        const current = await readCurrentContextHistory(session, null, 0);
        currentMessages = current.messages;
        tokenUsage = current.tokenUsage;
      }

      if (requestedLimit === null) {
        const messages: NormalizedMessage[] = [];
        for (const segment of clearedSegments) messages.push(...await readSegment(segment));
        messages.push(...currentMessages);
        const { page, hasMore } = sliceTailPage(messages, requestedLimit, Math.max(0, requestedOffset));
        return {
          messages: page.map((message) => ({ ...message, sessionId })),
          total: messages.length,
          hasMore,
          offset: requestedOffset,
          limit: requestedLimit,
          tokenUsage,
        };
      }

      // A cleared part never changes, so once its length is known it is read
      // again only when the page reaches it: the earlier parts of a long
      // session can be hundreds of megabytes, which every page read held in
      // memory and parsed again.
      const parts: Array<{ count: number; messages: NormalizedMessage[] | null; segment: ClearedContextSegment | null }> = [];
      for (const segment of clearedSegments) {
        const known = await knownClearedSegmentLength(sessionId, segment);
        if (known !== null) {
          parts.push({ count: known, messages: null, segment });
        } else {
          const messages = await readSegment(segment);
          await rememberClearedSegmentLength(sessionId, segment, messages.length);
          parts.push({ count: messages.length, messages, segment });
        }
      }
      parts.push({ count: currentMessages.length, messages: currentMessages, segment: null });

      const total = parts.reduce((sum, part) => sum + part.count, 0);
      const end = Math.max(0, total - Math.max(0, requestedOffset));
      const start = Math.max(0, end - Math.max(0, requestedLimit));
      const page: NormalizedMessage[] = [];
      let position = 0;
      for (const part of parts) {
        const partStart = position;
        position += part.count;
        if (position <= start || partStart >= end) continue;
        const messages = part.messages ?? await readSegment(part.segment!);
        page.push(...messages.slice(Math.max(0, start - partStart), Math.min(part.count, end - partStart)));
      }
      return {
        messages: page.map((message) => ({ ...message, sessionId })),
        total,
        hasMore: start > 0,
        offset: requestedOffset,
        limit: requestedLimit,
        tokenUsage,
      };
    }

    return readCurrentContextHistory(session, requestedLimit, requestedOffset);
  },

  /** The agents a Claude session spawned, most recently active first. */
  async listSubagents(sessionId: string): Promise<SubagentSummary[]> {
    const target = resolveClaudeSubagentTarget(sessionId);
    return target ? listClaudeSubagents(target.projectDir, target.providerSessionId) : [];
  },

  /** One subagent's transcript, normalized like the session history. 404 when the agent has none. */
  async fetchSubagentMessages(sessionId: string, agentId: string): Promise<NormalizedMessage[]> {
    const target = resolveClaudeSubagentTarget(sessionId);
    const messages = target
      ? await readClaudeSubagentMessages(target.projectDir, target.providerSessionId, agentId, sessionId)
      : null;
    if (!messages) {
      throw new AppError(`Subagent "${agentId}" was not found.`, {
        code: 'SUBAGENT_NOT_FOUND',
        statusCode: 404,
      });
    }
    return messages;
  },

  /**
   * Reads what one agent of a workflow run did, for the card that opened it.
   *
   * Not found covers both a provider that spawns no workflow agents and a run
   * that left no transcript for this agent: either way there is nothing to
   * show, and the card says so in one line.
   */
  async readWorkflowAgentActivity(sessionId: string, runId: string, agentId: string): Promise<WorkflowAgentActivity> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    const sessions = providerRegistry.resolveProvider(session.provider as LLMProvider).sessions;
    const activity = await sessions.readWorkflowAgentActivity?.(sessionId, runId, agentId);
    if (!activity) {
      throw new AppError(`Workflow agent "${agentId}" was not found.`, {
        code: 'WORKFLOW_AGENT_NOT_FOUND',
        statusCode: 404,
      });
    }

    return activity;
  },

  /**
   * Resolves one session (by app id, falling back to the provider-native id)
   * to its metadata plus the owning project.
   *
   * This backs deep links like `/session/:sessionId`: the frontend's paginated
   * project payloads only carry each project's first session page, so a
   * session opened directly by URL may not be present client-side at all —
   * this lookup is the authoritative way to learn which project owns it.
   */
  getSessionDetailsById(sessionId: string): SessionDetails {
    const session =
      sessionsDb.getSessionById(sessionId) ?? sessionsDb.getSessionByProviderSessionId(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    const projectPath = session.project_path?.trim() ? session.project_path : null;
    const project = projectPath ? projectsDb.getProjectPath(projectPath) : null;

    return {
      sessionId: session.session_id,
      provider: session.provider as LLMProvider,
      summary: session.custom_name?.trim() || '',
      createdAt: session.created_at ?? null,
      updatedAt: session.updated_at ?? null,
      lastActivity: session.updated_at ?? session.created_at ?? null,
      isArchived: Boolean(session.isArchived),
      project: project && projectPath
        ? {
            projectId: project.project_id,
            path: projectPath,
            fullPath: projectPath,
            displayName: resolveProjectDisplayName(projectPath, project.custom_project_name),
            isStarred: Boolean(project.isStarred),
            isArchived: Boolean(project.isArchived),
          }
        : null,
    };
  },

  /**
   * Returns archived sessions with enough project metadata for the sidebar to
   * group, filter, open, and restore them without a per-row follow-up query.
   */
  listArchivedSessions(): ArchivedSessionListItem[] {
    const archivedSessions = sessionsDb.getArchivedSessions();
    const projectCache = new Map<string, ReturnType<typeof projectsDb.getProjectPath>>();

    return archivedSessions.map((session) => {
      const projectPath = session.project_path?.trim() ? session.project_path : null;
      let project = null;

      if (projectPath) {
        if (!projectCache.has(projectPath)) {
          projectCache.set(projectPath, projectsDb.getProjectPath(projectPath));
        }
        project = projectCache.get(projectPath) ?? null;
      }

      return {
        sessionId: session.session_id,
        provider: session.provider as LLMProvider,
        projectId: project?.project_id ?? null,
        projectPath,
        projectDisplayName: resolveProjectDisplayName(projectPath, project?.custom_project_name),
        sessionTitle: session.custom_name?.trim() || session.session_id,
        createdAt: session.created_at ?? null,
        updatedAt: session.updated_at ?? null,
        lastActivity: session.updated_at ?? session.created_at ?? null,
        isProjectArchived: Boolean(project?.isArchived),
      };
    });
  },

  /**
   * Archives or permanently deletes one persisted session row by id.
   *
   * Soft-delete mirrors the project behavior by toggling `isArchived` so the
   * row disappears from active lists but remains restorable. Force-delete
   * optionally removes the transcript file before deleting the database row.
   */
  async deleteOrArchiveSessionById(
    sessionId: string,
    options: {
      force?: boolean;
      deletedFromDisk?: boolean;
    } = {},
  ): Promise<{ sessionId: string; action: 'archived' | 'deleted'; deletedFromDisk: boolean }> {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    if (!options.force) {
      sessionsDb.updateSessionIsArchived(sessionId, true);
      return {
        sessionId,
        action: 'archived',
        deletedFromDisk: false,
      };
    }

    let removedFromDisk = false;
    if (options.deletedFromDisk) {
      // Every file the conversation has lived in, not just the one the row
      // points at now: editing a message on a provider that rewinds by
      // branching moves the session onto a copy and leaves the earlier
      // transcript behind. Deleting only the current one would leave the
      // replaced turns on disk, and unreachable through the app.
      const transcripts = [
        ...(session.jsonl_path ? [session.jsonl_path] : []),
        ...sessionsDb.getSupersededTranscriptPaths(sessionId),
      ];
      for (const transcript of transcripts) {
        removedFromDisk = (await removeFileIfExists(transcript)) || removedFromDisk;
      }
    }

    sessionsDb.clearSupersededProviderSessions(sessionId);
    const deleted = sessionsDb.deleteSessionById(sessionId);
    if (!deleted) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    return {
      sessionId,
      action: 'deleted',
      deletedFromDisk: removedFromDisk,
    };
  },

  /**
   * Restores one archived session back into the active sidebar lists.
   */
  restoreSessionById(sessionId: string): { sessionId: string; isArchived: false } {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    sessionsDb.updateSessionIsArchived(sessionId, false);
    return { sessionId, isArchived: false };
  },

  /**
   * Renames one session by id without requiring the caller to pass provider.
   */
  renameSessionById(sessionId: string, summary: string): { sessionId: string; summary: string } {
    const session = sessionsDb.getSessionById(sessionId);
    if (!session) {
      throw new AppError(`Session "${sessionId}" was not found.`, {
        code: 'SESSION_NOT_FOUND',
        statusCode: 404,
      });
    }

    sessionsDb.updateSessionCustomName(sessionId, summary);
    return { sessionId, summary };
  },
};
