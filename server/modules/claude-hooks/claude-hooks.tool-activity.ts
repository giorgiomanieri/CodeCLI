/**
 * The tool Claude Code runs right now in a split-view terminal, as reported by
 * its PreToolUse / PostToolUse hooks, turned into `status` frames for the chat
 * beside it: "<tool>" when the tool starts, then "<tool> · N s" once a second,
 * and an empty text that puts the status line back when no tool is left open.
 *
 * Only sessions someone watches are tracked, and every entry goes when its
 * tool ends, the turn stops, the terminal exits or the last watcher leaves, so
 * no ticker outlives the tool it counts.
 */

export const TOOL_ACTIVITY_TICK_MS = 1000;

/** Tool ids that ended before their PreToolUse arrived (async hooks race); kept per session, oldest dropped first. */
const MAX_ENDED_IDS = 200;

export type ToolActivityTimers = {
  now(): number;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
};

const realTimers: ToolActivityTimers = {
  now: () => Date.now(),
  setInterval: (callback, ms) => {
    const handle = setInterval(callback, ms);
    // A ticker never keeps the server process alive on its own.
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** The frame the chat reads: `text` '' clears the terminal's status line. */
export function toolStatusEvent(sessionId: string, text: string) {
  return {
    kind: 'status' as const,
    sessionId,
    provider: 'claude' as const,
    text,
    canInterrupt: false,
    context: { source: 'terminal-hook' as const },
  };
}

/**
 * The status line names the tool only: the chat's activity indicator already
 * counts the seconds since the tool started. The frame is still sent once a
 * second, as the heartbeat that keeps the indicator from timing out.
 */
export function formatToolStatus(toolName: string, _elapsedMs: number): string {
  return toolName;
}

type SessionTools = {
  /** Open tools by tool_use_id, in start order: the last one is shown. */
  open: Map<string, { toolName: string; startedAt: number }>;
  ended: Set<string>;
  ticker: unknown;
};

export function createToolActivityTracker(deps: {
  send: (sessionId: string, payload: unknown) => void;
  timers?: ToolActivityTimers;
}) {
  const timers = deps.timers ?? realTimers;
  const sessions = new Map<string, SessionTools>();

  function current(entry: SessionTools): { toolName: string; startedAt: number } | null {
    let last: { toolName: string; startedAt: number } | null = null;
    for (const tool of entry.open.values()) last = tool;
    return last;
  }

  function publish(sessionId: string, entry: SessionTools): void {
    const tool = current(entry);
    deps.send(sessionId, toolStatusEvent(sessionId, tool ? formatToolStatus(tool.toolName, timers.now() - tool.startedAt) : ''));
  }

  function stopTicker(entry: SessionTools): void {
    if (entry.ticker !== null) {
      timers.clearInterval(entry.ticker);
      entry.ticker = null;
    }
  }

  function sessionFor(sessionId: string): SessionTools {
    let entry = sessions.get(sessionId);
    if (!entry) {
      entry = { open: new Map(), ended: new Set(), ticker: null };
      sessions.set(sessionId, entry);
    }
    return entry;
  }

  return {
    toolStarted(sessionId: string, toolUseId: string, toolName: string): void {
      const entry = sessionFor(sessionId);
      if (entry.ended.has(toolUseId) || entry.open.has(toolUseId)) return;
      entry.open.set(toolUseId, { toolName, startedAt: timers.now() });
      publish(sessionId, entry);
      if (entry.ticker === null) {
        entry.ticker = timers.setInterval(() => publish(sessionId, entry), TOOL_ACTIVITY_TICK_MS);
      }
    },

    toolFinished(sessionId: string, toolUseId: string): void {
      const entry = sessionFor(sessionId);
      entry.ended.add(toolUseId);
      if (entry.ended.size > MAX_ENDED_IDS) {
        entry.ended.delete(entry.ended.values().next().value as string);
      }
      if (!entry.open.delete(toolUseId)) return;
      if (entry.open.size === 0) stopTicker(entry);
      publish(sessionId, entry);
    },

    /** The turn stopped, the terminal exited or no one watches any more: forget the session. */
    endSession(sessionId: string, options: { notify?: boolean } = {}): void {
      const entry = sessions.get(sessionId);
      if (!entry) return;
      stopTicker(entry);
      const hadOpen = entry.open.size > 0;
      sessions.delete(sessionId);
      if (hadOpen && options.notify !== false) deps.send(sessionId, toolStatusEvent(sessionId, ''));
    },

    openToolCount(sessionId: string): number {
      return sessions.get(sessionId)?.open.size ?? 0;
    },

    hasTicker(sessionId: string): boolean {
      const entry = sessions.get(sessionId);
      return Boolean(entry && entry.ticker !== null);
    },
  };
}

export type ToolActivityTracker = ReturnType<typeof createToolActivityTracker>;
