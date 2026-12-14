import fsp from 'node:fs/promises';

import { readLatestModel } from '@/modules/providers/list/claude/claude-subagents.service.js';

/** A model is named on every assistant row, so the end of the transcript is enough to know it. */
const TAIL_BYTES = 64 * 1024;

const modelByTranscript = new Map<string, { mtimeMs: number; model: string | null }>();

/**
 * The model a session last ran on, read from the last 64 KB of its transcript
 * (a session's model is not stored in the database). The answer is cached per
 * file until the file's mtime changes, so listing the sidebar again costs one
 * stat per session. Null when the file is missing, unreadable or names no model.
 */
export async function readSessionModelFromTranscriptTail(transcriptPath: string | null | undefined): Promise<string | null> {
  if (!transcriptPath) {
    return null;
  }

  try {
    const stats = await fsp.stat(transcriptPath);
    const cached = modelByTranscript.get(transcriptPath);
    if (cached && cached.mtimeMs === stats.mtimeMs) {
      return cached.model;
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

    const model = readLatestModel(rows);
    modelByTranscript.set(transcriptPath, { mtimeMs: stats.mtimeMs, model });
    return model;
  } catch {
    return null;
  }
}
