import fsp from 'node:fs/promises';

import { deriveCacheTimer, type ClaudeCacheTimer } from '@/modules/providers/list/claude/claude-cache-timer.js';
import { readLatestModel } from '@/modules/providers/list/claude/claude-subagents.service.js';
import { textEndsWithQuestion } from '@/shared/utils.js';

/** A model is named on every assistant row, and every response carries its time and usage, so the end of the transcript is enough to know both. */
const TAIL_BYTES = 64 * 1024;

export type SessionTranscriptTail = { model: string | null; cache: ClaudeCacheTimer | null; asksUser: boolean };

const NOTHING: SessionTranscriptTail = { model: null, cache: null, asksUser: false };
const tailByTranscript = new Map<string, { mtimeMs: number; tail: SessionTranscriptTail }>();

/**
 * Whether the conversation stops at a question to the person: Claude's reply is
 * the last thing in it, and its last paragraph asks, before the options it may
 * list. A question mark in code or in an address asks nothing.
 */
function endsWithQuestion(rows: Record<string, any>[]): boolean {
  for (const row of [...rows].reverse()) {
    if (row.isSidechain || (row.type !== 'user' && row.type !== 'assistant')) continue;
    if (row.type === 'user') return false;
    const content: Array<Record<string, any>> = Array.isArray(row.message?.content) ? row.message.content : [];
    if (content.some((block) => block?.type === 'tool_use')) return false;
    const text = content.filter((block) => block?.type === 'text').map((block) => String(block.text ?? '')).join('\n');
    // A response is split over several rows; the one with its thinking says nothing.
    if (!text.trim()) continue;
    return textEndsWithQuestion(text);
  }
  return false;
}

/**
 * What the last 64 KB of a session's transcript says: the model the session
 * last ran on (not stored in the database) and when its prompt cache runs out
 * (see `deriveCacheTimer`), and whether it stops at a question, from one read and one parse. The answer is cached
 * per file until the file's mtime changes, so listing the sidebar again costs
 * one stat per session. Nothing known when the file is missing or unreadable.
 */
export async function readSessionTranscriptTail(transcriptPath: string | null | undefined): Promise<SessionTranscriptTail> {
  if (!transcriptPath) {
    return NOTHING;
  }

  try {
    const stats = await fsp.stat(transcriptPath);
    const cached = tailByTranscript.get(transcriptPath);
    if (cached && cached.mtimeMs === stats.mtimeMs) {
      return cached.tail;
    }

    const length = Math.min(stats.size, TAIL_BYTES);
    const handle = await fsp.open(transcriptPath, 'r');
    let text: string;
    try {
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, stats.size - length);
      text = buffer.toString('utf8');
    } finally {
      await handle.close();
    }

    const lines = text.split('\n');
    if (stats.size > length) {
      // The window starts mid-row, so its first line is a fragment.
      lines.shift();
    }
    const rows: Record<string, any>[] = [];
    for (const line of lines) {
      try {
        const row = JSON.parse(line);
        if (row && typeof row === 'object') {
          rows.push(row);
        }
      } catch {
        // Blank line, or a row still being written.
      }
    }

    const tail: SessionTranscriptTail = { model: readLatestModel(rows), cache: deriveCacheTimer(rows), asksUser: endsWithQuestion(rows) };
    tailByTranscript.set(transcriptPath, { mtimeMs: stats.mtimeMs, tail });
    return tail;
  } catch {
    return NOTHING;
  }
}

/** The model a session last ran on, from the tail of its transcript. Null when unknown. */
export async function readSessionModelFromTranscriptTail(transcriptPath: string | null | undefined): Promise<string | null> {
  return (await readSessionTranscriptTail(transcriptPath)).model;
}

/** When a session's prompt cache runs out, from the tail of its transcript. Null when unknown. */
export async function readSessionCacheFromTranscriptTail(transcriptPath: string | null | undefined): Promise<ClaudeCacheTimer | null> {
  return (await readSessionTranscriptTail(transcriptPath)).cache;
}

/** Whether a session stopped at a question to the person, from the tail of its transcript. Used for its tab's red dot. */
export async function readSessionAsksUserFromTranscriptTail(transcriptPath: string | null | undefined): Promise<boolean> {
  return (await readSessionTranscriptTail(transcriptPath)).asksUser;
}

/** What the end of a Codex rollout says of its session, for the sidebar's dot. */
export type CodexRolloutStatus = {
  /** A turn is under way: Codex opened it and has neither finished nor aborted it. */
  busy: boolean;
  /** When the turn under way started, in ms; null when none is. */
  startedAt: number | null;
  /** The last turn ended on a question to the person. */
  asksUser: boolean;
};

/** A status as read, with when the rollout last wrote a row (ms; null when no row says). */
type CodexRolloutReading = { status: CodexRolloutStatus; lastRowAt: number | null };

const CODEX_IDLE: CodexRolloutStatus = { busy: false, startedAt: null, asksUser: false };
/**
 * A turn whose rollout has not grown for this long is taken as over: Codex was
 * closed mid-turn and will never write its end. A turn at work writes its
 * progress every few seconds.
 */
const CODEX_STALE_TURN_MS = 15 * 60 * 1000;
// Keyed by size as well: on Windows a file Codex keeps open for appending
// keeps its old mtime while it grows.
const codexStatusByRollout = new Map<string, { size: number; mtimeMs: number; reading: CodexRolloutReading }>();

/**
 * Reads the state of a Codex session from the end of its rollout file: whether
 * a turn runs (the last `task_started` has no `task_complete` or
 * `turn_aborted` after it) and whether the last finished turn asks the person
 * something. This is what tells a session run by Codex outside CodeCLI (a
 * terminal) apart, since no chat run of this server drives it. Cached per file
 * until its mtime changes. Used by the sessions service (running sessions) and
 * the projects module (the red dot of a session that waits).
 */
export async function readCodexRolloutStatus(rolloutPath: string | null | undefined, now = Date.now()): Promise<CodexRolloutStatus> {
  if (!rolloutPath) return CODEX_IDLE;
  try {
    const stats = await fsp.stat(rolloutPath);
    const cached = codexStatusByRollout.get(rolloutPath);
    let reading = cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size ? cached.reading : null;
    if (!reading) {
      const length = Math.min(stats.size, TAIL_BYTES);
      const handle = await fsp.open(rolloutPath, 'r');
      let text: string;
      try {
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, stats.size - length);
        text = buffer.toString('utf8');
      } finally {
        await handle.close();
      }
      let status = CODEX_IDLE;
      let lastRowAt: number | null = null;
      const lines = text.split('\n');
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        const line = lines[index];
        if (lastRowAt === null) {
          // The newest row's time: what tells a silent turn from a working one.
          const stamp = /"timestamp":"([^"]+)"/.exec(line)?.[1];
          const at = stamp ? Date.parse(stamp) : NaN;
          if (Number.isFinite(at)) lastRowAt = at;
        }
        if (!line.includes('"event_msg"')) continue;
        let row: Record<string, any>;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        const type = row?.payload?.type;
        if (type === 'task_started') {
          const startedAt = Date.parse(row.timestamp);
          status = { busy: true, startedAt: Number.isFinite(startedAt) ? startedAt : stats.mtimeMs, asksUser: false };
          break;
        }
        if (type === 'task_complete') {
          const message = typeof row.payload.last_agent_message === 'string' ? row.payload.last_agent_message : '';
          status = { busy: false, startedAt: null, asksUser: textEndsWithQuestion(message) };
          break;
        }
        if (type === 'turn_aborted') break;
      }
      reading = { status, lastRowAt };
      codexStatusByRollout.set(rolloutPath, { size: stats.size, mtimeMs: stats.mtimeMs, reading });
    }
    const lastWriteAt = Math.max(reading.lastRowAt ?? 0, stats.mtimeMs);
    return reading.status.busy && now - lastWriteAt > CODEX_STALE_TURN_MS ? CODEX_IDLE : reading.status;
  } catch {
    return CODEX_IDLE;
  }
}
