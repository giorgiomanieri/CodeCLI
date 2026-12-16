/**
 * What the agent of each session is doing right now (thinking, writing, running
 * a tool, waiting for the person), built from Claude Code's hooks and from the
 * writes the sessions watcher sees in the transcript. Every change is sent to
 * all the connected clients, because the sidebar shows it for every session.
 */
import { broadcastToConnectedClients } from '@/modules/websocket/index.js';

export type AgentActivity = 'idle' | 'thinking' | 'writing' | 'tool' | 'waiting';

export type SessionActivityState = {
  activity: AgentActivity;
  toolName?: string;
  since: number;
};

export type ActivityEvent =
  | { kind: 'prompt' }
  | { kind: 'transcript-write' }
  | { kind: 'tool-start'; toolName: string }
  | { kind: 'tool-end' }
  | { kind: 'permission-open' }
  | { kind: 'permission-closed' }
  /** The person left the answer to the terminal: it still waits, and the next tool event tells that it was given. */
  | { kind: 'permission-deferred' }
  | { kind: 'notification' }
  | { kind: 'stop' }
  | { kind: 'session-end' }
  /** Internal: time passed with no event; ends the "writing" state after its quiet period. */
  | { kind: 'tick' };

/** What the reducer carries besides the public state; never sent to clients. */
export type TrackedActivityState = SessionActivityState & {
  /** Where "waiting" goes back to when the question is answered. */
  before?: SessionActivityState;
  /** How many permission requests and questions are open: what subagents do meanwhile does not answer them. */
  openRequests?: number;
  lastWriteAt?: number;
};

/** Writing goes back to thinking after this long without a transcript write. */
export const WRITING_QUIET_MS = 3000;

/** Right after a prompt (or a tool's end) the transcript write is the user's own line or a tool result, not the agent writing. */
export const WRITE_ECHO_MS = 1500;

export const IDLE_ACTIVITY: SessionActivityState = { activity: 'idle', since: 0 };

const publicState = (state: TrackedActivityState): SessionActivityState => ({
  activity: state.activity,
  ...(state.toolName ? { toolName: state.toolName } : {}),
  since: state.since,
});

export function reduceActivity(prev: TrackedActivityState, event: ActivityEvent, now: number): TrackedActivityState {
  switch (event.kind) {
    case 'prompt':
      return { activity: 'thinking', since: now };
    case 'transcript-write':
      // Only an open turn writes; a tool or a question in progress keeps its own state.
      if (prev.activity === 'thinking') {
        if (now - prev.since < WRITE_ECHO_MS) return prev;
        return { activity: 'writing', since: now, lastWriteAt: now };
      }
      if (prev.activity === 'writing') return { ...prev, lastWriteAt: now };
      return prev;
    case 'tick':
      if (prev.activity === 'writing' && now - (prev.lastWriteAt ?? prev.since) >= WRITING_QUIET_MS) {
        return { activity: 'thinking', since: now };
      }
      return prev;
    case 'tool-start':
      if (prev.openRequests) return { ...prev, before: { activity: 'tool', toolName: event.toolName, since: now } };
      return { activity: 'tool', toolName: event.toolName, since: now };
    case 'tool-end':
      if (prev.openRequests) return { ...prev, before: { activity: 'thinking', since: now } };
      return prev.activity === 'idle' ? prev : { activity: 'thinking', since: now };
    case 'permission-open':
      if (prev.activity === 'idle') return prev;
      if (prev.activity === 'waiting') return { ...prev, openRequests: (prev.openRequests ?? 0) + 1 };
      return { activity: 'waiting', since: now, before: publicState(prev), openRequests: 1 };
    case 'notification':
      // An idle prompt or any notice with no turn open is not the agent waiting mid-turn.
      if (prev.activity === 'idle' || prev.activity === 'waiting') return prev;
      return { activity: 'waiting', since: now, before: publicState(prev) };
    case 'permission-closed':
      if (prev.activity !== 'waiting') return prev;
      if ((prev.openRequests ?? 0) > 1) return { ...prev, openRequests: (prev.openRequests ?? 0) - 1 };
      return prev.before ? { ...prev.before, since: now } : { activity: 'thinking', since: now };
    case 'permission-deferred':
      return prev.openRequests ? { ...prev, openRequests: prev.openRequests - 1 } : prev;
    case 'stop':
    case 'session-end':
      return { activity: 'idle', since: now };
    default:
      return prev;
  }
}

export type ActivityTimers = {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

const realTimers: ActivityTimers = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => {
    const handle = setTimeout(callback, ms);
    // A pending tick never keeps the server process alive.
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The WebSocket frame sent to every client when a session's activity changes. */
export function sessionActivityEvent(sessionId: string, state: SessionActivityState) {
  return {
    kind: 'session_activity' as const,
    sessionId,
    activity: state.activity,
    ...(state.toolName ? { toolName: state.toolName } : {}),
    since: state.since,
  };
}

/** The tools that run a subagent. */
const AGENT_TOOL_NAMES = new Set(['Task', 'Agent']);

export function createActivityTracker(deps: {
  broadcast: (payload: string) => void;
  timers?: ActivityTimers;
}) {
  const timers = deps.timers ?? realTimers;
  const states = new Map<string, TrackedActivityState>();
  const quietTimers = new Map<string, unknown>();
  /** Tools started and not ended, so parallel tools do not end each other's state. */
  const openTools = new Map<string, Map<string, string>>();
  /**
   * Subagents (Task / Agent tools) started and not ended. Kept apart from
   * `openTools`: Stop ends the main turn, not the subagents it left running.
   */
  const runningAgents = new Map<string, Set<string>>();

  function clearQuietTimer(sessionId: string): void {
    const handle = quietTimers.get(sessionId);
    if (handle !== undefined) {
      timers.clearTimeout(handle);
      quietTimers.delete(sessionId);
    }
  }

  function scheduleTick(sessionId: string, state: TrackedActivityState): void {
    clearQuietTimer(sessionId);
    const wait = Math.max(0, WRITING_QUIET_MS - (timers.now() - (state.lastWriteAt ?? state.since)));
    quietTimers.set(sessionId, timers.setTimeout(() => {
      quietTimers.delete(sessionId);
      apply(sessionId, { kind: 'tick' });
    }, wait || 1));
  }

  function apply(sessionId: string, event: ActivityEvent): void {
    const prev = states.get(sessionId) ?? IDLE_ACTIVITY;
    const next = reduceActivity(prev, event, timers.now());
    if (next === prev) {
      // A tick that came a hair early: look again when the quiet period is over.
      if (event.kind === 'tick' && prev.activity === 'writing') scheduleTick(sessionId, prev);
      return;
    }
    if (next.activity === 'idle') {
      states.delete(sessionId);
      openTools.delete(sessionId);
    } else {
      states.set(sessionId, next);
    }

    clearQuietTimer(sessionId);
    if (next.activity === 'writing') scheduleTick(sessionId, next);

    const publicPrev = publicState(prev);
    const publicNext = publicState(next);
    if (publicPrev.activity === publicNext.activity && publicPrev.toolName === publicNext.toolName && publicPrev.since === publicNext.since) return;
    deps.broadcast(JSON.stringify(sessionActivityEvent(sessionId, publicNext)));
  }

  return {
    apply,
    prompt: (sessionId: string) => apply(sessionId, { kind: 'prompt' }),
    transcriptWritten: (sessionId: string) => apply(sessionId, { kind: 'transcript-write' }),
    toolStarted(sessionId: string, toolUseId: string, toolName: string): void {
      if (AGENT_TOOL_NAMES.has(toolName)) {
        const agents = runningAgents.get(sessionId) ?? new Set<string>();
        agents.add(toolUseId);
        runningAgents.set(sessionId, agents);
      }
      let tools = openTools.get(sessionId);
      if (!tools) {
        tools = new Map();
        openTools.set(sessionId, tools);
      }
      tools.set(toolUseId, toolName);
      apply(sessionId, { kind: 'tool-start', toolName });
    },
    toolFinished(sessionId: string, toolUseId: string): void {
      const agents = runningAgents.get(sessionId);
      if (agents?.delete(toolUseId) && agents.size === 0) runningAgents.delete(sessionId);
      const tools = openTools.get(sessionId);
      tools?.delete(toolUseId);
      if (tools && tools.size > 0) {
        // Another tool of the same turn still runs: show the latest one.
        const last = [...tools.values()].pop() as string;
        const current = states.get(sessionId);
        if (current?.activity !== 'tool' || current.toolName !== last) apply(sessionId, { kind: 'tool-start', toolName: last });
        return;
      }
      apply(sessionId, { kind: 'tool-end' });
    },
    permissionOpened: (sessionId: string) => apply(sessionId, { kind: 'permission-open' }),
    permissionClosed: (sessionId: string) => apply(sessionId, { kind: 'permission-closed' }),
    permissionDeferred: (sessionId: string) => apply(sessionId, { kind: 'permission-deferred' }),
    notified: (sessionId: string) => apply(sessionId, { kind: 'notification' }),
    stopped: (sessionId: string) => apply(sessionId, { kind: 'stop' }),
    sessionEnded: (sessionId: string) => {
      runningAgents.delete(sessionId);
      apply(sessionId, { kind: 'session-end' });
    },
    /** Whether the session's agent is at work: a turn open (no Stop since the prompt), or a subagent it started still running. */
    isBusy: (sessionId: string): boolean => states.has(sessionId) || (runningAgents.get(sessionId)?.size ?? 0) > 0,
    /** Every session that is not idle, for a client that connects later. */
    snapshot(): Record<string, SessionActivityState> {
      const out: Record<string, SessionActivityState> = {};
      for (const [sessionId, state] of states) out[sessionId] = publicState(state);
      return out;
    },
  };
}

export type ActivityTracker = ReturnType<typeof createActivityTracker>;

/** The server's single tracker: its frames go to every connected client. */
export const sessionActivityTracker = createActivityTracker({ broadcast: broadcastToConnectedClients });
