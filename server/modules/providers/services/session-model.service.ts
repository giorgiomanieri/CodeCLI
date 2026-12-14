import fsp from 'node:fs/promises';

import { deriveCacheTimer, type ClaudeCacheTimer } from '@/modules/providers/list/claude/claude-cache-timer.js';
import { readLatestModel } from '@/modules/providers/list/claude/claude-subagents.service.js';

/** A model is named on every assistant row, and every response carries its time and usage, so the end of the transcript is enough to know both. */
const TAIL_BYTES = 64 * 1024;

export type SessionTranscriptTail = { model: string | null; cache: ClaudeCacheTimer | null };

const NOTHING: SessionTranscriptTail = { model: null, cache: null };
const tailByTranscript = new Map<string, { mtimeMs: number; tail: SessionTranscriptTail }>();

/**
 * What the last 64 KB of a session's transcript says: the model the session
 * last ran on (not stored in the database) and when its prompt cache runs out
 * (see `deriveCacheTimer`), from one read and one parse. The answer is cached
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

    const tail: SessionTranscriptTail = { model: readLatestModel(rows), cache: deriveCacheTimer(rows) };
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
