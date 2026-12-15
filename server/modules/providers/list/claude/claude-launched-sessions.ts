/**
 * Facts that tie Claude sessions started with `start_session` to the session
 * that started them.
 *
 * A launcher's transcript holds an `mcp__ccd_session__start_session` call
 * whose result reads `Started session "<title>" (...)`. The launched
 * session's own transcript opens with a cross-session message and carries the
 * title as its `agentName`. The Desktop `local_…` id of the launched session
 * never appears in the launcher's transcript, so the two are matched by title
 * and time.
 */

export const START_SESSION_TOOL_NAME = 'mcp__ccd_session__start_session';

const STARTED_SESSION_PREFIX = 'Started session "';
const STARTED_SESSION_TITLE_REGEX = /^Started session "([\s\S]+?)" \(/;
const CROSS_SESSION_PREFIX = 'Another Claude session sent a message:';
const CROSS_SESSION_MARKER = '<cross-session-message from="local_';

export type StartedTitle = { title: string; at: string };

export type LaunchFacts = {
  /** Titles this session started, each stamped with the time of its successful result. */
  startedTitles: StartedTitle[];
  /** The session's own title when it was launched by another session, else null. */
  launchedTitle: string | null;
};

export type LaunchFactRow = {
  sessionId: string;
  projectPath: string;
  createdAt: string;
  launchedTitle: string | null;
  startedTitles: StartedTitle[];
};

type ContentBlock = Record<string, unknown>;

function contentBlocks(message: unknown): ContentBlock[] | null {
  const content = (message as { content?: unknown } | undefined)?.content;
  return Array.isArray(content) ? content.filter((block): block is ContentBlock => Boolean(block) && typeof block === 'object') : null;
}

/** The plain text of a message or tool-result content, which is either a string or text blocks. */
function contentText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((block) => (block && typeof block === 'object' && (block as ContentBlock).type === 'text'
      ? String((block as ContentBlock).text ?? '')
      : ''))
    .join('');
}

/**
 * The text of a user line typed or injected as a prompt; null for a line that
 * only carries tool results.
 */
function promptText(message: unknown): string | null {
  const content = (message as { content?: unknown } | undefined)?.content;
  if (typeof content === 'string') {
    return content;
  }
  const blocks = contentBlocks(message);
  if (!blocks || !blocks.some((block) => block.type === 'text')) {
    return null;
  }
  return contentText(blocks);
}

/** Whether a line added after the first reply can change `extractLaunchFacts`'s answer. Used by the session synchronizer to skip the rest. */
export const mayChangeLaunchFacts = (line: string): boolean =>
  line.includes('start_session') || line.includes('Started session') || line.includes('agentName');

/**
 * Reads one transcript's launch facts in a single pass.
 *
 * Lines that cannot matter are skipped before parsing, so this stays cheap on
 * long transcripts.
 */
export function extractLaunchFacts(lines: string[]): LaunchFacts {
  const pendingTitles = new Map<string, string>();
  const startedTitles: StartedTitle[] = [];
  let firstPromptSeen = false;
  let opensWithCrossSessionMessage = false;
  let agentName: string | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const mayMatter = line.includes('start_session')
      // The quote after the prefix is escaped inside the JSON line.
      || line.includes('Started session')
      || (agentName === null && line.includes('agentName'))
      || (!firstPromptSeen && line.includes('"user"'));
    if (!mayMatter) {
      continue;
    }

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!data || typeof data !== 'object') {
      continue;
    }

    if (agentName === null && typeof data.agentName === 'string' && data.agentName.trim()) {
      agentName = data.agentName.trim();
    }

    if (data.type === 'assistant') {
      for (const block of contentBlocks(data.message) ?? []) {
        if (block.type !== 'tool_use' || block.name !== START_SESSION_TOOL_NAME || typeof block.id !== 'string') {
          continue;
        }
        const title = (block.input as { title?: unknown } | undefined)?.title;
        pendingTitles.set(block.id, typeof title === 'string' ? title : '');
      }
      continue;
    }

    if (data.type !== 'user') {
      continue;
    }

    if (!firstPromptSeen) {
      const text = promptText(data.message);
      if (text !== null) {
        firstPromptSeen = true;
        opensWithCrossSessionMessage = text.trimStart().startsWith(CROSS_SESSION_PREFIX)
          && text.includes(CROSS_SESSION_MARKER);
      }
    }

    for (const block of contentBlocks(data.message) ?? []) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') {
        continue;
      }
      const requestedTitle = pendingTitles.get(block.tool_use_id);
      if (requestedTitle === undefined || block.is_error === true) {
        continue;
      }
      pendingTitles.delete(block.tool_use_id);
      const text = contentText(block.content).trimStart();
      if (!text.startsWith(STARTED_SESSION_PREFIX) || typeof data.timestamp !== 'string') {
        continue;
      }
      // The requested title is exact even when it contains quotes; the
      // result text is the fallback for a call without one.
      const title = requestedTitle && text.startsWith(`${STARTED_SESSION_PREFIX}${requestedTitle}"`)
        ? requestedTitle
        : STARTED_SESSION_TITLE_REGEX.exec(text)?.[1];
      if (title) {
        startedTitles.push({ title, at: data.timestamp });
      }
    }
  }

  return {
    startedTitles,
    launchedTitle: opensWithCrossSessionMessage ? agentName : null,
  };
}

function toTime(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? Number.NaN : time;
}

/**
 * Picks each launched session's launcher.
 *
 * The parent is the session of the same project that started the child's
 * title most recently, at or before the child was created. A title restarted
 * on several days therefore sends each child to the launch that preceded it.
 * A child with no such launch gets no entry and stays top level.
 *
 * Returns child session id → parent session id.
 */
export function assignLaunchParents(rows: LaunchFactRow[]): Map<string, string> {
  const launchesByProjectTitle = new Map<string, Array<{ sessionId: string; at: number }>>();
  for (const row of rows) {
    for (const started of row.startedTitles) {
      const at = toTime(started.at);
      if (Number.isNaN(at)) {
        continue;
      }
      const key = JSON.stringify([row.projectPath, started.title]);
      const launches = launchesByProjectTitle.get(key) ?? [];
      launches.push({ sessionId: row.sessionId, at });
      launchesByProjectTitle.set(key, launches);
    }
  }

  const parents = new Map<string, string>();
  for (const row of rows) {
    if (!row.launchedTitle) {
      continue;
    }
    const createdAt = toTime(row.createdAt);
    if (Number.isNaN(createdAt)) {
      continue;
    }
    const launches = launchesByProjectTitle.get(JSON.stringify([row.projectPath, row.launchedTitle])) ?? [];
    let best: { sessionId: string; at: number } | null = null;
    for (const launch of launches) {
      if (launch.sessionId === row.sessionId || launch.at > createdAt) {
        continue;
      }
      if (!best || launch.at > best.at || (launch.at === best.at && launch.sessionId < best.sessionId)) {
        best = launch;
      }
    }
    if (best) {
      parents.set(row.sessionId, best.sessionId);
    }
  }
  return parents;
}
