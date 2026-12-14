/**
 * What every compact tool row needs to know about its call: the kind of tool,
 * which picks the row's icon (see ToolRowParts), and how long the call took.
 */

export type ToolCategory =
  | 'edit'
  | 'read'
  | 'search'
  | 'web'
  | 'bash'
  | 'todo'
  | 'task'
  | 'agent'
  | 'plan'
  | 'question'
  | 'default';

export function getToolCategory(toolName: string): ToolCategory {
  if (['Edit', 'Write', 'ApplyPatch'].includes(toolName)) return 'edit';
  if (toolName === 'Read') return 'read';
  if (['Grep', 'Glob'].includes(toolName)) return 'search';
  if (['WebSearch', 'WebFetch'].includes(toolName)) return 'web';
  if (['Bash', 'PowerShell'].includes(toolName)) return 'bash';
  if (['TodoWrite', 'TodoRead'].includes(toolName)) return 'todo';
  if (['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'].includes(toolName)) return 'task';
  if (toolName === 'Task' || toolName === 'Agent') return 'agent';
  if (toolName === 'exit_plan_mode' || toolName === 'ExitPlanMode') return 'plan';
  if (toolName === 'AskUserQuestion') return 'question';
  return 'default';
}

const toEpochMs = (value: unknown): number | undefined => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  return undefined;
};

/** Time between a call and its result, or undefined while either end is unknown. */
export function toolDurationMs(startedAt: unknown, finishedAt: unknown): number | undefined {
  const start = toEpochMs(startedAt);
  const end = toEpochMs(finishedAt);
  if (start === undefined || end === undefined || end < start) return undefined;
  return end - start;
}

/** Tenths of a second under ten seconds, whole seconds up to a minute, then minutes and seconds. */
export function formatToolDuration(durationMs: number): string {
  if (durationMs < 10_000) return `${(durationMs / 1_000).toFixed(1)}s`;
  const seconds = Math.round(durationMs / 1_000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
