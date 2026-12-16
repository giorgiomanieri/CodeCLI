import fsp from 'node:fs/promises';

import type { BackgroundTaskSummary } from '@/shared/types.js';

type TranscriptRow = Record<string, any>;

/** What a row must hold to say anything about a background command; the rest of a long transcript is not parsed. */
const RELEVANT_ROW = /"Bash"|"PowerShell"|"TaskStop"|backgroundTaskId|<task-notification>/;

// A transcript is read again only when it changed: the poll that asks runs every few seconds.
const cache = new Map<string, { mtimeMs: number; launchedAfter: number; tasks: BackgroundTaskSummary[] }>();

const readTag = (text: string, tag: string): string | undefined =>
  new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(text)?.[1];

/** The commands launched in the background after `launchedAfter` that have neither reported back nor been stopped. */
function findRunningShells(transcript: string, launchedAfter: number): BackgroundTaskSummary[] {
  const commands = new Map<string, string>();
  const running = new Map<string, BackgroundTaskSummary>();

  for (const line of transcript.split('\n')) {
    if (!RELEVANT_ROW.test(line)) continue;
    let row: TranscriptRow;
    try {
      row = JSON.parse(line) as TranscriptRow;
    } catch {
      continue;
    }
    // The other kinds of row quote the conversation again; a subagent's commands are its own.
    if (row.isSidechain || !['user', 'assistant', 'queue-operation'].includes(row.type)) continue;

    const content: unknown = row.type === 'queue-operation' ? row.content : row.message?.content;
    const blocks: TranscriptRow[] = Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }];
    for (const block of blocks) {
      if (block.type === 'tool_use' && block.name === 'TaskStop') {
        running.delete(String(block.input?.task_id ?? block.input?.shell_id));
      } else if (block.type === 'tool_use') {
        commands.set(block.id, String(block.input?.description || block.input?.command || ''));
      } else if (block.type === 'text' && row.type !== 'assistant' && String(block.text).trimStart().startsWith('<task-notification>')) {
        running.delete(String(readTag(block.text, 'task-id')));
      }
    }

    const taskId: unknown = row.toolUseResult?.backgroundTaskId;
    const toolUseId = blocks.find((block) => block.type === 'tool_result')?.tool_use_id;
    const startedAt = Date.parse(row.timestamp);
    // The commands of an earlier process ended with it.
    if (typeof taskId !== 'string' || !taskId || !toolUseId || !(startedAt >= launchedAfter)) continue;
    running.set(taskId, {
      taskId,
      toolUseId,
      taskType: 'local_bash',
      description: commands.get(toolUseId) ?? '',
      startedAt,
      isInTerminal: true,
    });
  }
  return [...running.values()];
}

/**
 * The background commands a Claude CLI session still has running, read from its
 * transcript: its process says only that there are some. Used by the sessions
 * service for the running-sessions poll. Empty when the transcript cannot be read.
 */
export async function listRunningTerminalShells(
  transcriptPath: string | null | undefined,
  launchedAfter: number,
): Promise<BackgroundTaskSummary[]> {
  if (!transcriptPath) return [];
  try {
    const { mtimeMs } = await fsp.stat(transcriptPath);
    const known = cache.get(transcriptPath);
    if (known?.mtimeMs === mtimeMs && known.launchedAfter === launchedAfter) return known.tasks;
    const tasks = findRunningShells(await fsp.readFile(transcriptPath, 'utf8'), launchedAfter);
    cache.set(transcriptPath, { mtimeMs, launchedAfter, tasks });
    return tasks;
  } catch {
    return [];
  }
}
