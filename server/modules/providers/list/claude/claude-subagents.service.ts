import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';

import {
  ClaudeSessionsProvider,
  findClaudeSubagentTranscript,
  readClaudeSubagentMeta,
} from '@/modules/providers/list/claude/claude-sessions.provider.js';
import type { NormalizedMessage } from '@/shared/index.js';
import { isClaudeNonTurnMessageRow } from '@/shared/utils.js';

type AnyRecord = Record<string, any>;

export type SubagentSummary = {
  agentId: string;
  description: string | null;
  subagentType: string | null;
  /** The model the agent's latest reply names (`claude-haiku-4-5-...`); null until it has replied. */
  model: string | null;
  startedAt: string | null;
  lastActivityAt: string;
  messageCount: number;
  /** Whether its transcript stops in the middle of the work. A killed agent looks the same, so age matters too. */
  isRunning: boolean;
};

/** An agent id names a file under the session's `subagents/` folder, so nothing else may reach the disk. */
export const CLAUDE_SUBAGENT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const SUBAGENT_FILE_PATTERN = /^agent-([A-Za-z0-9_-]+)\.jsonl$/;

/** Reads every complete JSON row; a row still being written (cut short) is skipped. */
async function readJsonlRows(filePath: string): Promise<AnyRecord[]> {
  const rows: AnyRecord[] = [];
  const rl = readline.createInterface({ input: fs.createReadStream(filePath), crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line.trim()) {
        continue;
      }
      try {
        const row = JSON.parse(line);
        if (row && typeof row === 'object') {
          rows.push(row as AnyRecord);
        }
      } catch {
        // Half-written row: the agent is still appending to the file.
      }
    }
  } finally {
    rl.close();
  }
  return rows;
}

const readString = (value: unknown): string | null => (
  typeof value === 'string' && value.trim() ? value : null
);

/**
 * The model an agent ran on: what its latest assistant row names. Rows Claude
 * Code fabricates locally are stamped `<synthetic>` and name no model.
 */
export function readLatestModel(rows: AnyRecord[]): string | null {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const message = rows[index].message;
    if (!message || typeof message !== 'object' || message.role !== 'assistant') {
      continue;
    }
    const model = readString(message.model)?.trim();
    if (model && !model.startsWith('<')) {
      return model;
    }
  }
  return null;
}

const contentBlocks = (row: AnyRecord): AnyRecord[] => (Array.isArray(row.message?.content) ? row.message.content : []);

/**
 * Whether the agent still has work to do, from the last rows of its transcript:
 * it is over when its last turn is a reply that calls no tool, when it handed
 * its report back, or when it was interrupted. Request records carry a
 * `message` too, so only real turns are looked at.
 */
export function isSubagentRunning(rows: AnyRecord[]): boolean {
  const turns = rows.filter((row) => (row.type === 'user' || row.type === 'assistant') && row.message && typeof row.message === 'object');
  const last = turns[turns.length - 1];
  if (!last) return true;
  if (last.type === 'user') {
    const text = typeof last.message.content === 'string' ? last.message.content : contentBlocks(last).find((block) => block.type === 'text')?.text;
    if (typeof text === 'string' && text.startsWith('[Request interrupted')) return false;
    const reply = turns.filter((row) => row.type === 'assistant').pop();
    return !(reply && contentBlocks(reply).some((block) => block.type === 'tool_use' && block.name === 'SubagentHandback'));
  }
  if (contentBlocks(last).some((block) => block.type === 'tool_use')) return true;
  return last.message.stop_reason !== 'end_turn' && last.message.stop_reason !== 'stop_sequence';
}

const TAIL_BYTES = 256 * 1024;

/** `isSubagentRunning` from the end of the file alone, for the watcher that asks at every write. */
export async function readSubagentIsRunning(transcriptPath: string): Promise<boolean> {
  const { size } = await fsp.stat(transcriptPath);
  const { rows } = await readCompleteRowsFrom(transcriptPath, Math.max(0, size - TAIL_BYTES));
  return isSubagentRunning(rows);
}

/** Summaries by transcript path: a finished agent's file never changes, and a session can hold a hundred. */
const summaryCache = new Map<string, { size: number; mtimeMs: number; rows: SummaryFromRows }>();
const SUMMARY_CACHE_LIMIT = 2_000;

type SummaryFromRows = Pick<SubagentSummary, 'model' | 'startedAt' | 'lastActivityAt' | 'messageCount' | 'isRunning'>;

async function readSummaryFromRows(transcriptPath: string): Promise<SummaryFromRows> {
  const stats = await fsp.stat(transcriptPath);
  const cached = summaryCache.get(transcriptPath);
  if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) return cached.rows;
  const rows = await readJsonlRows(transcriptPath);
  const timestamps = rows
    .map((row) => readString(row.timestamp))
    .filter((value): value is string => value !== null && !Number.isNaN(Date.parse(value)));
  const summary: SummaryFromRows = {
    model: readLatestModel(rows),
    startedAt: timestamps[0] ?? null,
    lastActivityAt: timestamps[timestamps.length - 1] ?? stats.mtime.toISOString(),
    messageCount: rows.filter((row) => row.message && typeof row.message === 'object').length,
    isRunning: isSubagentRunning(rows),
  };
  summaryCache.delete(transcriptPath);
  summaryCache.set(transcriptPath, { size: stats.size, mtimeMs: stats.mtimeMs, rows: summary });
  if (summaryCache.size > SUMMARY_CACHE_LIMIT) summaryCache.delete(summaryCache.keys().next().value as string);
  return summary;
}

type LaunchInfo = Map<string, { description: string | null; subagentType: string | null }>;

/**
 * What was read of each parent transcript: up to `offset` (the end of its last complete line),
 * with the size and mtime seen then. The parent of a long session grows to many MB and the list
 * is asked for again on every refresh, so only the bytes added since are read.
 */
const launchInfoCache = new Map<string, { offset: number; size: number; mtimeMs: number; launches: LaunchInfo }>();
const LAUNCH_INFO_CACHE_LIMIT = 200;

function noteLaunches(launches: LaunchInfo, rows: AnyRecord[]): void {
  for (const row of rows) {
    const result = row.toolUseResult;
    const agentId = result && typeof result === 'object' ? readString(result.agentId) : null;
    if (agentId) {
      launches.set(agentId, {
        description: readString(result.description),
        subagentType: readString(result.agentType) ?? readString(result.subagent_type),
      });
    }
  }
}

/** The complete rows from `start` on, and where the last complete line ends. */
async function readCompleteRowsFrom(filePath: string, start: number): Promise<{ rows: AnyRecord[]; end: number }> {
  const chunks: Buffer[] = [];
  for await (const chunk of fs.createReadStream(filePath, { start })) {
    chunks.push(chunk as Buffer);
  }
  const buffer = Buffer.concat(chunks);
  const lastNewline = buffer.lastIndexOf(0x0a);
  if (lastNewline < 0) {
    return { rows: [], end: start };
  }
  const rows: AnyRecord[] = [];
  for (const line of buffer.subarray(0, lastNewline).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (row && typeof row === 'object') rows.push(row as AnyRecord);
    } catch {
      // A row that is not JSON: skipped, as in readJsonlRows.
    }
  }
  return { rows, end: start + lastNewline + 1 };
}

/** What the parent session recorded when it launched each agent, keyed by agent id. */
async function readLaunchInfo(
  projectDir: string,
  providerSessionId: string,
): Promise<LaunchInfo> {
  const filePath = path.join(projectDir, `${providerSessionId}.jsonl`);
  let stats: fs.Stats;
  try {
    stats = await fsp.stat(filePath);
  } catch {
    launchInfoCache.delete(filePath);
    return new Map();
  }

  let cached = launchInfoCache.get(filePath);
  if (cached && cached.size === stats.size && cached.mtimeMs === stats.mtimeMs) {
    return new Map(cached.launches);
  }
  // Shorter than what was read: the file was rewritten, so it is read again from the start.
  if (!cached || stats.size < cached.offset) {
    cached = { offset: 0, size: 0, mtimeMs: 0, launches: new Map() };
  }
  try {
    const { rows, end } = await readCompleteRowsFrom(filePath, cached.offset);
    noteLaunches(cached.launches, rows);
    cached.offset = end;
  } catch {
    return new Map(cached.launches);
  }
  cached.size = stats.size;
  cached.mtimeMs = stats.mtimeMs;
  launchInfoCache.delete(filePath);
  launchInfoCache.set(filePath, cached);
  if (launchInfoCache.size > LAUNCH_INFO_CACHE_LIMIT) {
    launchInfoCache.delete(launchInfoCache.keys().next().value as string);
  }
  return new Map(cached.launches);
}

/** How many agents the session of this transcript spawned: their files are only counted, not read. */
export async function countClaudeSubagents(transcriptPath: string | null | undefined): Promise<number> {
  if (!transcriptPath) return 0;
  try {
    const entries = await fsp.readdir(path.join(transcriptPath.replace(/\.jsonl$/, ''), 'subagents'));
    return entries.filter((name) => SUBAGENT_FILE_PATTERN.test(name)).length;
  } catch {
    return 0;
  }
}

/** The agents a Claude session spawned, most recently active first. */
export async function listClaudeSubagents(
  projectDir: string,
  providerSessionId: string,
): Promise<SubagentSummary[]> {
  const subagentsDir = path.join(projectDir, providerSessionId, 'subagents');
  let entries: string[];
  try {
    entries = await fsp.readdir(subagentsDir);
  } catch {
    return [];
  }

  const files = entries
    .map((name) => ({ name, match: SUBAGENT_FILE_PATTERN.exec(name) }))
    .filter((entry): entry is { name: string; match: RegExpExecArray } => entry.match !== null);
  if (files.length === 0) {
    return [];
  }

  const launches = await readLaunchInfo(projectDir, providerSessionId);
  const summaries = await Promise.all(files.map(async ({ name, match }): Promise<SubagentSummary | null> => {
    const agentId = match[1];
    const transcriptPath = path.join(subagentsDir, name);
    try {
      const [fromRows, meta] = await Promise.all([
        readSummaryFromRows(transcriptPath),
        readClaudeSubagentMeta(transcriptPath.replace(/\.jsonl$/, '.meta.json')),
      ]);
      const launch = launches.get(agentId);
      return {
        agentId,
        description: meta.description ?? launch?.description ?? null,
        subagentType: meta.agentType ?? launch?.subagentType ?? null,
        ...fromRows,
      };
    } catch {
      return null;
    }
  }));

  return summaries
    .filter((summary): summary is SubagentSummary => summary !== null)
    .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
}

/** One agent's transcript in the same normalized shape as the session history, or null when there is none. */
export async function readClaudeSubagentMessages(
  projectDir: string,
  providerSessionId: string,
  agentId: string,
  sessionId: string,
): Promise<NormalizedMessage[] | null> {
  if (!CLAUDE_SUBAGENT_ID_PATTERN.test(agentId)) {
    return null;
  }
  const located = await findClaudeSubagentTranscript(projectDir, providerSessionId, agentId);
  if (!located) {
    return null;
  }

  const rows = (await readJsonlRows(located.transcriptPath))
    .filter((row) => !isClaudeNonTurnMessageRow(row));
  return new ClaudeSessionsProvider().normalizeTranscript(rows, sessionId);
}
