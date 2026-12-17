import fsp from 'node:fs/promises';
import path from 'node:path';

/** The four counters of the API's `usage`. */
type TokenCounts = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** What `GET /api/code-mode-usage` answers: the last `days` of Claude Code's transcripts on this computer. */
export type CodeModeUsageSummary = {
  days: number;
  /** Sessions that ran scripts (Claude Code's Code Mode), and the tokens their work would have taken without it. */
  codeMode: { sessions: number; tokens: TokenCounts; classicEstimate: number };
  classic: { sessions: number; tokens: TokenCounts };
};

type Response = { timeMs: number; counts: TokenCounts; extra: number };
type ParsedFile = { size: number; mtimeMs: number; usesScripts: boolean; responses: Map<string, Response> };

const WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;
// A model pass costs at least its context; this stands for the request and the tool result around it.
const PASS_OVERHEAD_TOKENS = 200;
const OPERATION = /\$\`|\$\(|\btools\.\w+\(|\bfile\([^)]*\)\.(?:text|json|lines|slice)\(|\bedit\(|\bwrite\(|\bsearchTools\(|\bdescribeTool\(/g;

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const zero = (): TokenCounts => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const total = (counts: TokenCounts) => counts.input + counts.output + counts.cacheRead + counts.cacheWrite;

/** The operations a Code Mode script runs: each would have been a pass of the model in classic mode. Exported for its tests. */
export function countScriptOperations(code: string): number {
  return code.match(OPERATION)?.length ?? 0;
}

function parseTranscript(content: string, filePath: string): Pick<ParsedFile, 'usesScripts' | 'responses'> {
  const responses = new Map<string, Response>();
  let usesScripts = false;
  let anonymous = 0;
  for (const text of content.split('\n')) {
    if (!text.includes('"assistant"')) continue;
    let row: Record<string, any>;
    try {
      row = JSON.parse(text);
    } catch {
      continue;
    }
    const message = row?.message;
    if (row?.type !== 'assistant' || !message || typeof message !== 'object') continue;
    const scripts = (Array.isArray(message.content) ? message.content : [])
      .filter((block: any) => block?.type === 'tool_use' && block.name === 'REPL' && typeof block.input?.code === 'string');
    if (scripts.length) usesScripts = true;
    const usage = message.usage;
    if (!usage) continue;
    const counts = { input: count(usage.input_tokens), output: count(usage.output_tokens), cacheRead: count(usage.cache_read_input_tokens), cacheWrite: count(usage.cache_creation_input_tokens) };
    const context = counts.input + counts.cacheRead + counts.cacheWrite;
    const extra = scripts.reduce((sum: number, block: any) => sum + Math.max(countScriptOperations(block.input.code) - 1, 0) * (context + PASS_OVERHEAD_TOKENS), 0);
    // A response split over rows repeats its id: the last row has the final counters, each row may hold a script.
    const id = typeof message.id === 'string' ? message.id : `${filePath}#${anonymous++}`;
    const known = responses.get(id);
    responses.set(id, { timeMs: Date.parse(row.timestamp) || 0, counts, extra: (known?.extra ?? 0) + extra });
  }
  return { usesScripts, responses };
}

async function listDirectory(directory: string) {
  try {
    return await fsp.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Used by the module's barrel. `readFile` is replaceable for the tests, which count the reads. */
export function createCodeModeUsageService({
  projectsDir,
  now = Date.now,
  readFile = (filePath: string) => fsp.readFile(filePath, 'utf8'),
}: { projectsDir: () => string; now?: () => number; readFile?: (filePath: string) => Promise<string> }) {
  // Each transcript is read again only once it changes: a few hundred megabytes would otherwise be read at every look.
  const cache = new Map<string, ParsedFile>();
  let running: Promise<CodeModeUsageSummary> | null = null;

  const parse = async (filePath: string, since: number): Promise<ParsedFile | null> => {
    const stats = await fsp.stat(filePath).catch(() => null);
    if (!stats || stats.mtimeMs < since) return null;
    const known = cache.get(filePath);
    if (known && known.size === stats.size && known.mtimeMs === stats.mtimeMs) return known;
    const content = await readFile(filePath).catch(() => '');
    const parsed = { size: stats.size, mtimeMs: stats.mtimeMs, ...parseTranscript(content, filePath) };
    cache.set(filePath, parsed);
    // The first look reads every transcript: other requests get their turn between files.
    await new Promise((resolve) => { setImmediate(resolve); });
    return parsed;
  };

  const compute = async (): Promise<CodeModeUsageSummary> => {
    const since = now() - WINDOW_DAYS * DAY_MS;
    const summary: CodeModeUsageSummary = { days: WINDOW_DAYS, codeMode: { sessions: 0, tokens: zero(), classicEstimate: 0 }, classic: { sessions: 0, tokens: zero() } };
    // A resumed or copied session, or a subagent, repeats responses: the first file to hold one counts it.
    const counted = new Set<string>();
    const root = projectsDir();
    const files = new Set<string>();
    for (const project of (await listDirectory(root)).filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      const projectDir = path.join(root, project.name);
      const sessions = (await listDirectory(projectDir)).filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl')).sort((a, b) => a.name.localeCompare(b.name));
      for (const sessionFile of sessions) {
        const mainPath = path.join(projectDir, sessionFile.name);
        const subagentsDir = path.join(projectDir, sessionFile.name.slice(0, -'.jsonl'.length), 'subagents');
        const subagentPaths = (await listDirectory(subagentsDir)).filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl')).map((entry) => path.join(subagentsDir, entry.name)).sort();
        const main = await parse(mainPath, since);
        const parts = [main, ...(await Promise.all(subagentPaths.map((filePath) => parse(filePath, since))))];
        [mainPath, ...subagentPaths].forEach((filePath) => files.add(filePath));
        const mode = main?.usesScripts ? summary.codeMode : summary.classic;
        let hasResponses = false;
        for (const part of parts) {
          for (const [id, response] of part?.responses ?? []) {
            if (response.timeMs < since || counted.has(id)) continue;
            counted.add(id);
            hasResponses = true;
            for (const key of Object.keys(mode.tokens) as (keyof TokenCounts)[]) mode.tokens[key] += response.counts[key];
            if (mode === summary.codeMode) summary.codeMode.classicEstimate += total(response.counts) + response.extra;
          }
        }
        if (hasResponses) mode.sessions += 1;
      }
    }
    // Deleted transcripts leave the cache.
    for (const filePath of cache.keys()) if (!files.has(filePath)) cache.delete(filePath);
    return summary;
  };

  return {
    /** The summary of the last 30 days; requests that arrive while one is being made share it. */
    summary(): Promise<CodeModeUsageSummary> {
      running ??= compute().finally(() => { running = null; });
      return running;
    },
  };
}
