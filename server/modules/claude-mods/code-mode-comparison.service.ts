import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { AppError } from '@/shared/utils.js';

const runFile = promisify(execFile);
const GIT_OUTPUT_LIMIT = 64 * 1024 * 1024;
const MAX_COPY_BYTES = 1024 * 1024 * 1024;
/** Over the limit above, the files larger than this stay out of the copies: pictures, audio and video, rather than code. */
const LARGE_FILE_BYTES = 1024 * 1024;
const PARALLEL_COPIES = 16;
const MAX_ANSWER_LENGTH = 4000;
const MODELS = new Set(['', 'fable', 'opus', 'sonnet', 'haiku']);
/** Left out of the copy of a folder that is not a git repository, which has no ignore rules to follow. */
const SKIPPED_FOLDERS = new Set(['.git', 'node_modules']);

/** What one side of a comparison used and produced. */
export type CodeModeMeasure = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Null where Claude did not report it. */
  costUsd: number | null;
  durationMs: number | null;
  /** Claude's agentic turns. */
  steps: number;
  models: string[];
  answer: string | null;
  files: Array<{ path: string; added: number | null; removed: number | null }>;
  deniedCalls: number;
  /** The longest time without a step, and the tools waited for; none when it was Claude's answer. */
  longestWait: { ms: number; tools: string[] };
  error: string | null;
};

export type CodeModeComparison = {
  status: 'running' | 'done' | 'cancelled' | 'failed';
  startedAt: string;
  task: string;
  error: string | null;
  /** What the two copies hold; null until they are ready. */
  copy: { files: number; leftOut: number; leftOutBytes: number } | null;
  /** Without Code Mode, then with it. */
  sides: [CodeModeMeasure | null, CodeModeMeasure | null];
};

type RunClaudeTask = (options: {
  cwd: string; codeMode: boolean; model: string; task: string; note: string; signal: AbortSignal;
  /** Called with each line Claude prints, as it arrives. */
  onLine: (line: string) => void;
}) => Promise<string>;

type ComparisonDependencies = {
  /** The most one copy may hold before its large files are left out. */
  maxCopyBytes?: number;
  /** Runs one headless `claude -p` and resolves all it printed. */
  runTask: RunClaudeTask;
  getProjectPath: (projectId: string) => string | null;
};

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const record = (value: unknown): Record<string, unknown> =>
  (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const invalid = (message: string, code = 'INVALID_COMPARISON') => new AppError(message, { code, statusCode: 400 });

/** Finds where a run stood still, from the lines of `claude -p --output-format stream-json` as they arrive. Exported for its test. */
export function createWaitTracker(now: () => number = Date.now) {
  const pending = new Map<unknown, string>();
  let last = now();
  let longest: CodeModeMeasure['longestWait'] = { ms: 0, tools: [] };
  return {
    onLine(line: string) {
      let event: Record<string, unknown>;
      try {
        event = record(JSON.parse(line));
      } catch {
        return;
      }
      // The other lines report no progress of the task.
      if (event.type !== 'assistant' && event.type !== 'user' && event.type !== 'result') return;
      const time = now();
      if (time - last > longest.ms) longest = { ms: time - last, tools: [...new Set(pending.values())] };
      last = time;
      const content = record(event.message).content;
      for (const block of Array.isArray(content) ? content.map(record) : []) {
        if (block.type === 'tool_use') pending.set(block.id, String(block.name));
        else if (block.type === 'tool_result') pending.delete(block.tool_use_id);
      }
    },
    longest: () => longest,
  };
}

/** Reads the last line of `claude -p --output-format stream-json`, its result. Exported for its test. */
export function readTaskResult(output: string): Omit<CodeModeMeasure, 'files' | 'longestWait'> {
  let result: Record<string, unknown>;
  try {
    result = record(JSON.parse(output.trim().split('\n').at(-1) ?? ''));
  } catch {
    throw new Error(output.trim().slice(-400) || 'Claude gave no result.');
  }
  // Per model rather than `usage`, which leaves the subagents' tokens out.
  const models = Object.entries(record(result.modelUsage)).map(([name, usage]) => ({ name, usage: record(usage) }));
  const total = (key: string) => models.reduce((sum, model) => sum + count(model.usage[key]), 0);
  const answer = typeof result.result === 'string' ? result.result.slice(0, MAX_ANSWER_LENGTH) : null;
  return {
    inputTokens: total('inputTokens'),
    outputTokens: total('outputTokens'),
    cacheReadTokens: total('cacheReadInputTokens'),
    cacheWriteTokens: total('cacheCreationInputTokens'),
    costUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,
    durationMs: typeof result.duration_ms === 'number' ? result.duration_ms : null,
    steps: count(result.num_turns),
    models: models.map((model) => model.name),
    answer,
    deniedCalls: Array.isArray(result.permission_denials) ? result.permission_denials.length : 0,
    error: result.is_error === true ? answer || String(result.subtype ?? 'error') : null,
  };
}

/** Git as the comparison needs it: no hooks, signing or line-ending changes from the user's own configuration. */
const git = async (cwd: string, args: string[]) => (await runFile('git', [
  '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
  '-c', 'core.quotepath=false', '-c', 'core.longpaths=true', '-c', 'user.name=CodeCLI', '-c', 'user.email=codecli@localhost', ...args,
], { cwd, maxBuffer: GIT_OUTPUT_LIMIT, windowsHide: true })).stdout;

async function listProjectFiles(projectPath: string): Promise<string[]> {
  try {
    return (await git(projectPath, ['ls-files', '-co', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
  } catch {
    const files: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      // A folder the user may not read is left out: Claude could not read it either.
      for (const entry of await fs.readdir(path.join(projectPath, folder), { withFileTypes: true }).catch(() => [])) {
        const name = path.join(folder, entry.name);
        if (entry.isFile()) files.push(name);
        else if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name)) await walk(name);
      }
    };
    await walk('');
    return files;
  }
}

/** Copies the project as it is now, uncommitted work included, into repositories of their own. */
async function copyProject(projectPath: string, maxBytes: number, targets: string[], signal: AbortSignal): Promise<NonNullable<CodeModeComparison['copy']>> {
  let files: Array<{ name: string; size: number }> = [];
  for (const name of await listProjectFiles(projectPath)) {
    signal.throwIfAborted();
    const source = path.join(projectPath, name);
    const stats = await fs.lstat(source).catch(() => null);
    // A deleted file still in git's index, a submodule or a link: nothing to copy, or a way out of the copy.
    if (!stats?.isFile()) continue;
    files.push({ name, size: stats.size });
  }
  const bytesOf = (list: typeof files) => list.reduce((sum, file) => sum + file.size, 0);
  const all = files;
  if (bytesOf(all) > maxBytes) files = all.filter((file) => file.size <= LARGE_FILE_BYTES);
  const bytes = bytesOf(files);
  if (bytes > maxBytes) throw new Error('Even without its large files the project is over 1 GB: open one of its folders as a project.');
  const folders = new Set(files.flatMap(({ name }) => targets.map((target) => path.dirname(path.join(target, name)))));
  for (const folder of folders) await fs.mkdir(folder, { recursive: true });
  const queue = files.values();
  await Promise.all(Array.from({ length: PARALLEL_COPIES }, async () => {
    for (const { name } of queue) {
      signal.throwIfAborted();
      for (const target of targets) {
        // A file deleted since it was listed is left out.
        await fs.copyFile(path.join(projectPath, name), path.join(target, name)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
    }
  }));
  await Promise.all(targets.map(async (target) => {
    await fs.mkdir(target, { recursive: true });
    await git(target, ['init', '-q']);
    // Over the project's own .gitattributes: LFS and line-ending conversions are slow on a whole project,
    // and show files as changed that nobody touched.
    await fs.mkdir(path.join(target, '.git', 'info'), { recursive: true });
    await fs.writeFile(path.join(target, '.git', 'info', 'attributes'), '* -text -filter -ident -working-tree-encoding\n');
    // Every file counts as a big one here, so git writes a single pack instead of thousands of small files.
    await git(target, ['-c', 'core.bigFileThreshold=1', '-c', 'core.compression=0', 'add', '-A']);
    await git(target, ['-c', 'gc.auto=0', 'commit', '-q', '--allow-empty', '-m', 'Before the comparison']);
  }));
  return { files: files.length, leftOut: all.length - files.length, leftOutBytes: bytesOf(all) - bytes };
}

async function readChanges(folder: string): Promise<CodeModeMeasure['files']> {
  await git(folder, ['add', '-A']);
  // Against the first commit, so what Claude committed by itself counts too.
  const first = (await git(folder, ['rev-list', '--max-parents=0', 'HEAD'])).trim().split('\n')[0];
  return (await git(folder, ['diff', '--cached', '--numstat', '--no-renames', first])).split('\n').filter(Boolean).map((line) => {
    const [added, removed, ...name] = line.split('\t');
    // Binary files have "-" for both.
    return { path: name.join('\t'), added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) };
  });
}

/**
 * Compares Claude with and without Code Mode: the same task run once each way on
 * copies of a project. One at a time, kept in memory until the next. Used by
 * the claude-mods routes.
 */
export function createCodeModeComparisonService({ runTask, getProjectPath, maxCopyBytes = MAX_COPY_BYTES }: ComparisonDependencies) {
  let current: CodeModeComparison | null = null;
  let abort: AbortController | null = null;

  const runComparison = async (comparison: CodeModeComparison, projectPath: string, task: string, model: string, signal: AbortSignal) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'codecli-comparison-'));
    // The same folder name on both sides: Claude reads it, and it must not tell them apart.
    const folders = ['1', '2'].map((side) => path.join(root, side, path.basename(projectPath) || 'project'));
    // Set once the copies are gone: a finished comparison leaves nothing behind.
    let status: CodeModeComparison['status'] = 'done';
    try {
      const copy = await copyProject(projectPath, maxCopyBytes, folders, signal);
      comparison.copy = copy;
      const note = `This folder is a temporary copy of a project${copy.leftOut > 0 ? ', without its files over 1 MB' : ''}. Work only inside it: if something the task needs is missing, say so instead of looking for it elsewhere on the computer.`;
      await Promise.all(folders.map(async (cwd, index) => {
        const wait = createWaitTracker();
        const measure = readTaskResult(await runTask({ cwd, codeMode: index === 1, model, task, note, signal, onLine: wait.onLine }));
        comparison.sides[index] = { ...measure, longestWait: wait.longest(), files: await readChanges(cwd) };
      }));
    } catch (error) {
      if (signal.aborted) {
        status = 'cancelled';
      } else {
        status = 'failed';
        comparison.error = error instanceof Error ? error.message : String(error);
        // The other side would go on spending tokens for a comparison that cannot be made.
        abort?.abort();
      }
    } finally {
      await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => undefined);
      comparison.status = status;
    }
  };

  const begin = (task: string): CodeModeComparison => {
    if (current?.status === 'running') {
      throw new AppError('A comparison is already running.', { code: 'COMPARISON_RUNNING', statusCode: 409 });
    }
    current = { task, status: 'running', startedAt: new Date().toISOString(), error: null, copy: null, sides: [null, null] };
    return current;
  };

  return {
    get: (): CodeModeComparison | null => current,
    cancel(): CodeModeComparison | null {
      if (current?.status === 'running') abort?.abort();
      return current;
    },
    startTask(input: { projectId?: unknown; task?: unknown; model?: unknown }): CodeModeComparison {
      const task = typeof input.task === 'string' ? input.task.trim() : '';
      const model = typeof input.model === 'string' ? input.model : '';
      if (!task || !MODELS.has(model)) throw invalid('A task and a known model are required.');
      const projectPath = typeof input.projectId === 'string' ? getProjectPath(input.projectId) : null;
      if (!projectPath) throw new AppError('Project not found.', { code: 'PROJECT_NOT_FOUND', statusCode: 404 });
      // The whole home folder or a drive: everything the user has, and the folder of the copies itself.
      const holds = (inner: string) => {
        const way = path.relative(projectPath, inner);
        return way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way);
      };
      if (holds(os.homedir()) || holds(os.tmpdir())) {
        throw invalid('This folder is too broad to copy: open the folder of a single project.', 'COMPARISON_FOLDER_TOO_BROAD');
      }
      const plain = (text: string) => text.replaceAll('\\', '/').toLowerCase();
      if (plain(task).includes(plain(projectPath))) {
        throw invalid('The task names the project by its full path, so Claude would change the original. Use paths inside the project.', 'COMPARISON_ABSOLUTE_PATH');
      }
      const comparison = begin(task);
      abort = new AbortController();
      void runComparison(comparison, projectPath, task, model, abort.signal);
      return comparison;
    },
  };
}
