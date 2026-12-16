import fsp from 'node:fs/promises';

import { deriveCacheTimer, type ClaudeCacheTimer } from '@/modules/providers/list/claude/claude-cache-timer.js';
import { readLatestModel } from '@/modules/providers/list/claude/claude-subagents.service.js';

/** A model is named on every assistant row, and every response carries its time and usage, so the end of the transcript is enough to know both. */
const TAIL_BYTES = 64 * 1024;

export type SessionTranscriptTail = { model: string | null; cache: ClaudeCacheTimer | null; asksUser: boolean };

const NOTHING: SessionTranscriptTail = { model: null, cache: null, asksUser: false };
const tailByTranscript = new Map<string, { mtimeMs: number; tail: SessionTranscriptTail }>();

const LIST_ITEM = /^\s*(?:[-*+•]|\d{1,2}[.)]|[A-Za-z][.)])\s|^\s{2,}\S/;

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
    const lines = text
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/`[^`]*`|https?:\/\/\S+/g, '_')
      .split('\n')
      .filter((line) => line.trim());
    const closing = lines.filter((line) => !LIST_ITEM.test(line)).at(-1) ?? '';
    return /[?？]/.test(closing);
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
