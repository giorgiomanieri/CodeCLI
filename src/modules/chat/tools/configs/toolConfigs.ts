/**
 * Centralized tool configuration registry
 * Defines display behavior for all tool types 
 */

import { i18n } from '@/modules/i18n';

/** Read when a row is drawn, never at import time, so it follows the chosen language. */
const text = (key: string, options?: Record<string, unknown>): string => i18n.t(`chat:toolConfigs.${key}`, options);

/** A task's status as the agent reports it, in words when it is one of the known ones. */
const taskStatusText = (status: string): string =>
  i18n.t(`chat:toolRows.taskStatus.${status}`, { defaultValue: status });

export type ToolDisplayConfig = {
  input: {
    type: 'one-line' | 'collapsible' | 'plan' | 'hidden';
    // One-line config
    icon?: string;
    label?: string;
    getValue?: (input: any) => string;
    getSecondary?: (input: any) => string | undefined;
    action?: 'copy' | 'open-file' | 'jump-to-results' | 'none';
    style?: string;
    wrapText?: boolean;
    // Collapsible config
    title?: string | ((input: any) => string);
    defaultOpen?: boolean;
    contentType?: 'diff' | 'markdown' | 'file-list' | 'todo-list' | 'text' | 'task' | 'question-answer';
    getContentProps?: (input: any, helpers?: any) => any;
    actionButton?: 'file-button' | 'none';
  };
  result?: {
    hidden?: boolean;
    hideOnSuccess?: boolean;
    type?: 'one-line' | 'collapsible' | 'plan' | 'special';
    title?: string | ((result: any) => string);
    defaultOpen?: boolean;
    // Special result handlers
    contentType?: 'markdown' | 'file-list' | 'todo-list' | 'text' | 'success-message' | 'task' | 'question-answer';
    getMessage?: (result: any) => string;
    getContentProps?: (result: any, context?: { toolName: string }) => any;
  };
};

/**
 * Input keys that identify what a call operated on, most specific first. Used
 * to summarize a tool this registry has no entry for.
 */
const DESCRIPTIVE_INPUT_KEYS = [
  'command', 'cmd', 'file_path', 'path', 'filePath', 'pattern', 'query', 'url',
  'prompt', 'description', 'name', 'selector', 'text', 'skill', 'id',
] as const;

/** Builds a one-line summary of an unmapped tool's input. */
function summarizeToolInput(input: unknown): string {
  if (typeof input === 'string') {
    return input.length > 80 ? `${input.slice(0, 80)}…` : input || text('parameters');
  }
  if (!input || typeof input !== 'object') {
    return text('parameters');
  }

  const record = input as Record<string, unknown>;
  for (const key of DESCRIPTIVE_INPUT_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      const single = value.replace(/\s+/g, ' ').trim();
      return single.length > 80 ? `${single.slice(0, 80)}…` : single;
    }
  }

  const keys = Object.keys(record);
  return keys.length > 0 ? keys.slice(0, 3).join(', ') : text('parameters');
}

function sortJsonKeys(_key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
}

function containsJsonNumber(value: unknown): boolean {
  if (typeof value === 'number') {
    return true;
  }
  return value !== null && typeof value === 'object' && Object.values(value).some(containsJsonNumber);
}

// The Codex SDK wraps text blocks in an object. Keep the raw output whenever
// unwrapping would hide non-text blocks, annotations, or separate structured data.
function readWrappedMcpText(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const { content, structured_content, ...otherFields } = value as Record<string, unknown>;
  if (Object.values(otherFields).some((field) => field != null) || !Array.isArray(content) || content.length === 0) {
    return undefined;
  }
  if (!content.every((block) => block?.type === 'text' && typeof block.text === 'string'
    && Object.keys(block).every((key) => key === 'type' || key === 'text' || block[key] == null))) {
    return undefined;
  }

  const text = content.map((block) => block.text).join('\n');
  if (structured_content != null) {
    try {
      const parsedText: unknown = JSON.parse(text);
      // JSON.parse can round distinct integers and decimals to the same Number.
      if (containsJsonNumber(parsedText) || containsJsonNumber(structured_content)) {
        return undefined;
      }
      if (JSON.stringify(parsedText, sortJsonKeys) !== JSON.stringify(structured_content, sortJsonKeys)) {
        return undefined;
      }
    } catch {
      return undefined;
    }
  }
  return text || undefined;
}

/**
 * Turns a namespaced MCP tool id into something readable.
 *
 * Providers name MCP tools `mcp__<server>__<tool>`, which is accurate and
 * unreadable. The tool part is the action; the server is context.
 *
 * Used by chat's ToolRenderer to label every tool row.
 */
/**
 * Headers for the surfaces every provider is normalized onto.
 *
 * The canonical tool names are Claude's, so a Codex plan update would otherwise
 * announce itself as `TodoWrite`. Naming the surface instead of the tool keeps
 * the two providers reading as one product.
 */
const UNIFIED_TOOL_LABEL_KEYS: Record<string, string> = {
  TodoWrite: 'checklist',
  TodoRead: 'checklist',
  AskUserQuestion: 'question',
};

export function formatToolDisplayName(toolName: string): string {
  const unifiedLabelKey = UNIFIED_TOOL_LABEL_KEYS[toolName];
  if (unifiedLabelKey) {
    return text(unifiedLabelKey);
  }

  const mcpMatch = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(toolName);
  if (!mcpMatch) {
    return toolName;
  }
  return `${mcpMatch[2]} (${mcpMatch[1]})`;
}

export const TOOL_CONFIGS: Record<string, ToolDisplayConfig> = {
  // ============================================================================
  // COMMAND TOOLS
  // ============================================================================

  Bash: {
    input: {
      type: 'one-line',
      icon: 'terminal',
      getValue: (input) => input.command,
      getSecondary: (input) => input.description,
      action: 'copy',
      style: 'terminal',
      wrapText: true,
    },
    result: {
      hideOnSuccess: true,
      type: 'special'
    }
  },

  // Claude exposes a separate PowerShell tool on Windows. It is the same
  // interaction as Bash, so it gets the same command row rather than falling
  // through to the generic parameter dump.
  PowerShell: {
    input: {
      type: 'one-line',
      icon: 'terminal',
      getValue: (input) => input.command,
      getSecondary: (input) => input.description,
      action: 'copy',
      style: 'terminal',
      wrapText: true,
    },
    result: {
      hideOnSuccess: true,
      type: 'special'
    }
  },

  // ============================================================================
  // WEB TOOLS
  // ============================================================================

  WebSearch: {
    input: {
      type: 'one-line',
      get label() { return text('search'); },
      getValue: (input) => input.query || '',
      action: 'none',
    },
    result: {
      type: 'collapsible',
      title: () => text('searchResults'),
      defaultOpen: false,
      contentType: 'text',
      getContentProps: (result) => ({ content: String(result?.content || ''), format: 'plain' })
    }
  },

  WebFetch: {
    input: {
      type: 'one-line',
      get label() { return text('fetch'); },
      getValue: (input) => input.url || '',
      action: 'none',
    },
    result: {
      type: 'collapsible',
      title: () => text('fetchedPage'),
      defaultOpen: false,
      contentType: 'text',
      getContentProps: (result) => ({ content: String(result?.content || ''), format: 'plain' })
    }
  },

  // ============================================================================
  // FILE OPERATION TOOLS
  // ============================================================================

  Read: {
    input: {
      type: 'one-line',
      label: 'Read',
      getValue: (input) => input.file_path || '',
      action: 'open-file',
    },
    result: {
      hidden: true
    }
  },

  Edit: {
    input: {
      type: 'collapsible',
      title: (input) => {
        const filename = input.file_path?.split('/').pop() || input.file_path || text('file');
        return `${filename}`;
      },
      defaultOpen: false,
      contentType: 'diff',
      actionButton: 'none',
      getContentProps: (input) => ({
        oldContent: input.old_string,
        newContent: input.new_string,
        filePath: input.file_path,
        badge: text('edit'),
        badgeColor: 'gray'
      })
    },
    result: {
      hideOnSuccess: true
    }
  },

  Write: {
    input: {
      type: 'collapsible',
      title: (input) => {
        const filename = input.file_path?.split('/').pop() || input.file_path || text('file');
        return `${filename}`;
      },
      defaultOpen: false,
      contentType: 'diff',
      actionButton: 'none',
      getContentProps: (input) => ({
        oldContent: '',
        newContent: input.content,
        filePath: input.file_path,
        badge: text('new'),
        badgeColor: 'green'
      })
    },
    result: {
      hideOnSuccess: true
    }
  },

  ApplyPatch: {
    input: {
      type: 'collapsible',
      title: (input) => {
        const filename = input.file_path?.split('/').pop() || input.file_path || text('file');
        return `${filename}`;
      },
      defaultOpen: false,
      contentType: 'diff',
      actionButton: 'none',
      getContentProps: (input) => ({
        oldContent: input.old_string,
        newContent: input.new_string,
        filePath: input.file_path,
        badge: text('patch'),
        badgeColor: 'gray'
      })
    },
    result: {
      hideOnSuccess: true
    }
  },

  // ============================================================================
  // SEARCH TOOLS
  // ============================================================================

  Grep: {
    input: {
      type: 'one-line',
      label: 'Grep',
      getValue: (input) => input.pattern,
      getSecondary: (input) => input.path ? text('inPath', { path: input.path }) : undefined,
      action: 'jump-to-results',
    },
    result: {
      type: 'collapsible',
      defaultOpen: false,
      title: (result) => {
        const toolData = result.toolUseResult || {};
        const count = toolData.numFiles || toolData.filenames?.length || 0;
        return text('foundFiles', { count });
      },
      contentType: 'file-list',
      getContentProps: (result) => {
        const toolData = result.toolUseResult || {};
        return {
          files: toolData.filenames || []
        };
      }
    }
  },

  Glob: {
    input: {
      type: 'one-line',
      label: 'Glob',
      getValue: (input) => input.pattern,
      getSecondary: (input) => input.path ? text('inPath', { path: input.path }) : undefined,
      action: 'jump-to-results',
    },
    result: {
      type: 'collapsible',
      defaultOpen: false,
      title: (result) => {
        const toolData = result.toolUseResult || {};
        const count = toolData.numFiles || toolData.filenames?.length || 0;
        return text('foundFiles', { count });
      },
      contentType: 'file-list',
      getContentProps: (result) => {
        const toolData = result.toolUseResult || {};
        return {
          files: toolData.filenames || []
        };
      }
    }
  },

  // ============================================================================
  // TODO TOOLS
  // ============================================================================

  // Every provider's running checklist normalizes onto this tool — Claude's
  // TodoWrite and its incremental Task tracker, Codex's update_plan and
  // todo_list — so one renderer covers all of them.
  TodoWrite: {
    input: {
      type: 'collapsible',
      // Naming the step in flight makes a collapsed checklist say what the
      // agent is doing right now, not just how far along it is.
      title: (input) => {
        const todos = Array.isArray(input?.todos) ? input.todos : [];
        if (todos.length === 0) {
          return text('updatingChecklist');
        }

        const done = todos.filter((todo: any) => todo?.status === 'completed').length;
        const active = todos.find((todo: any) => todo?.status === 'in_progress');
        if (active) {
          return `${String(active.activeForm || active.content)} — ${done}/${todos.length}`;
        }
        return done === todos.length
          ? text('checklistDone', { done, total: todos.length })
          : text('checklistProgress', { done, total: todos.length });
      },
      defaultOpen: true,
      contentType: 'todo-list',
      getContentProps: (input) => ({
        todos: input.todos
      })
    },
    // The checklist itself already shows the new state, so a separate
    // acknowledgement row would only repeat it. Failures still surface.
    result: {
      hideOnSuccess: true
    }
  },

  TodoRead: {
    input: {
      type: 'one-line',
      label: 'TodoRead',
      getValue: () => text('readingList'),
      action: 'none',
    },
    result: {
      type: 'collapsible',
      contentType: 'todo-list',
      getContentProps: (result) => {
        try {
          const content = String(result.content || '');
          let todos = null;
          if (content.startsWith('[')) {
            todos = JSON.parse(content);
          }
          return { todos, isResult: true };
        } catch (e) {
          console.warn('Failed to parse todo list content:', e);
          return { todos: [], isResult: true };
        }
      }
    }
  },

  // ============================================================================
  // TASK TOOLS (TaskCreate, TaskUpdate, TaskList, TaskGet)
  // ============================================================================

  TaskCreate: {
    input: {
      type: 'one-line',
      get label() { return text('task'); },
      getValue: (input) => input.subject || text('creatingTask'),
      getSecondary: (input) => input.status ? taskStatusText(input.status) : undefined,
      action: 'none',
    },
    result: {
      hideOnSuccess: true
    }
  },

  TaskUpdate: {
    input: {
      type: 'one-line',
      get label() { return text('task'); },
      getValue: (input) => {
        const parts = [];
        if (input.taskId) parts.push(`#${input.taskId}`);
        if (input.status) parts.push(taskStatusText(input.status));
        if (input.subject) parts.push(`"${input.subject}"`);
        return parts.join(' → ') || text('updatingTask');
      },
      action: 'none',
    },
    result: {
      hideOnSuccess: true
    }
  },

  TaskList: {
    input: {
      type: 'one-line',
      get label() { return text('tasks'); },
      getValue: () => text('listingTasks'),
      action: 'none',
    },
    result: {
      type: 'collapsible',
      defaultOpen: true,
      title: () => text('taskList'),
      contentType: 'task',
      getContentProps: (result) => ({
        content: String(result?.content || '')
      })
    }
  },

  TaskGet: {
    input: {
      type: 'one-line',
      get label() { return text('task'); },
      getValue: (input) => input.taskId ? `#${input.taskId}` : text('fetchingTask'),
      action: 'none',
    },
    result: {
      type: 'collapsible',
      defaultOpen: true,
      title: () => text('taskDetails'),
      contentType: 'task',
      getContentProps: (result) => ({
        content: String(result?.content || '')
      })
    }
  },

  // ============================================================================
  // SUBAGENT TASK TOOL
  // ============================================================================

  // Claude's async subagent tool. A row that actually spawned an agent is
  // rendered by SubagentPanel; this config only supplies the name and preview
  // used by tool grouping.
  Agent: {
    input: {
      type: 'collapsible',
      title: (input) => input.description || input.subagent_type || text('subagent'),
      defaultOpen: false,
      contentType: 'markdown',
      getContentProps: (input) => ({ content: input.prompt || '' })
    },
    result: {
      hideOnSuccess: true
    }
  },

  Task: {
    input: {
      type: 'collapsible',
      title: (input) => {
        const subagentType = input.subagent_type || text('agent');
        const description = input.description || text('runningTask');
        return text('subagentTitle', { type: subagentType, description });
      },
      defaultOpen: false,
      contentType: 'markdown',
      getContentProps: (input) => {
        // If only prompt exists (and required fields), show just the prompt
        // Otherwise show all available fields
        const hasOnlyPrompt = input.prompt &&
          !input.model &&
          !input.resume;

        if (hasOnlyPrompt) {
          return {
            content: input.prompt || ''
          };
        }

        // Format multiple fields
        const parts = [];

        if (input.model) {
          parts.push(`**${text('model')}** ${input.model}`);
        }

        if (input.prompt) {
          parts.push(`**${text('prompt')}**\n${input.prompt}`);
        }

        if (input.resume) {
          parts.push(`**${text('resumingFrom')}** ${input.resume}`);
        }

        return {
          content: parts.join('\n\n')
        };
      },
    },
    result: {
      type: 'collapsible',
      title: () => text('subagentResult'),
      defaultOpen: false,
      contentType: 'markdown',
      getContentProps: (result) => {
        // Handle agent results which may have complex structure
        if (result && result.content) {
          let content = result.content;
          // If content is a JSON string, try to parse it (agent results may arrive serialized)
          if (typeof content === 'string') {
            try {
              const parsed = JSON.parse(content);
              if (Array.isArray(parsed)) {
                content = parsed;
              }
            } catch {
              // Not JSON — use as-is
              return { content };
            }
          }
          // If content is an array (typical for agent responses with multiple text blocks)
          if (Array.isArray(content)) {
            const textContent = content
              .filter((item: any) => item.type === 'text')
              .map((item: any) => item.text)
              .join('\n\n');
            return { content: textContent || text('noResponseText') };
          }
          return { content: String(content) };
        }
        // Fallback to string representation
        return { content: String(result || text('noResponse')) };
      }
    }
  },

  // ============================================================================
  // INTERACTIVE TOOLS
  // ============================================================================

  // Both providers normalize the ask-the-user round trip onto this tool —
  // Claude's AskUserQuestion and Codex's request_user_input — and the backend
  // folds the chosen answers into the input, so the question and the answer
  // render as one card instead of a question card and an opaque result blob.
  AskUserQuestion: {
    input: {
      type: 'collapsible',
      // A single answered question puts the choice straight in the header;
      // that is the part the user came back to read.
      title: (input: any) => {
        const questions = Array.isArray(input?.questions) ? input.questions : [];
        const answers = input?.answers || {};
        if (questions.length === 1) {
          const header = questions[0]?.header || text('question');
          const answer = answers[questions[0]?.question];
          return answer ? `${header} — ${answer}` : header;
        }

        const answered = questions.filter((question: any) => answers[question?.question]).length;
        return answered > 0
          ? text('questionsAnswered', { count: questions.length, answered })
          : text('questions', { count: questions.length });
      },
      defaultOpen: true,
      contentType: 'question-answer',
      getContentProps: (input: any) => ({
        questions: input.questions || [],
        answers: input.answers || {}
      }),
    },
    // The result only restates the selection the input now carries.
    result: {
      hideOnSuccess: true
    }
  },

  // ============================================================================
  // PLAN TOOLS
  // ============================================================================

  exit_plan_mode: {
    input: {
      type: 'plan',
      title: () => text('implementationPlan'),
      defaultOpen: true,
      contentType: 'markdown',
      getContentProps: (input) => ({
        content: input.plan?.replace(/\\n/g, '\n') || input.plan
      })
    },
    result: {
      hidden: true
    }
  },

  // Also register as ExitPlanMode (the actual tool name used by Claude)
  ExitPlanMode: {
    input: {
      type: 'plan',
      title: () => text('implementationPlan'),
      defaultOpen: true,
      contentType: 'markdown',
      getContentProps: (input) => ({
        content: input.plan?.replace(/\\n/g, '\n') || input.plan
      })
    },
    result: {
      hidden: true
    }
  },

  // An `exec` row only survives translation when nothing in the script was
  // recognized, so show the script as code instead of pretending it is a
  // command that ran.
  exec: {
    input: {
      type: 'collapsible',
      title: () => text('sandboxScript'),
      defaultOpen: false,
      contentType: 'text',
      getContentProps: (input) => ({
        content: typeof input === 'string' ? input : JSON.stringify(input, null, 2),
        format: 'code'
      })
    },
    result: {
      type: 'collapsible',
      title: () => text('output'),
      contentType: 'text',
      getContentProps: (result) => ({ content: String(result?.content || ''), format: 'plain' })
    }
  },

  // ============================================================================
  // DEFAULT FALLBACK
  // ============================================================================

  Default: {
    input: {
      type: 'collapsible',
      // A tool with no config still deserves a line that says what it did.
      // Every row reading "Parameters" is what made unmapped provider tools
      // unreadable in the transcript.
      title: (input) => summarizeToolInput(input),
      defaultOpen: false,
      contentType: 'text',
      getContentProps: (input) => ({
        content: typeof input === 'string' ? input : JSON.stringify(input, null, 2),
        format: 'code'
      })
    },
    result: {
      type: 'collapsible',
      title: () => text('output'),
      contentType: 'text',
      getContentProps: (result, context) => {
        let content = result?.content || '';

        // Handle MCP format: array of objects with type and text fields
        if (typeof content === 'string') {
          try {
            const parsed = JSON.parse(content);
            if (Array.isArray(parsed)) {
              const textParts = parsed
                .filter((p: any) => p.type === 'text' && p.text)
                .map((p: any) => p.text);
              if (textParts.length > 0) {
                content = textParts.join('\n');
              }
            } else if (context?.toolName.startsWith('mcp__')) {
              content = readWrappedMcpText(parsed) ?? content;
            }
          } catch {
            // Not JSON or not MCP format, use as-is
          }
        } else if (Array.isArray(content)) {
          const textParts = content
            .filter((p: any) => p.type === 'text' && p.text)
            .map((p: any) => p.text);
          if (textParts.length > 0) {
            content = textParts.join('\n');
          } else {
            content = JSON.stringify(content, null, 2);
          }
        } else if (typeof content === 'object' && content !== null) {
          content = JSON.stringify(content, null, 2);
        }

        return {
          content: String(content),
          format: 'plain'
        };
      }
    }
  }
};

/**
 * Get configuration for a tool, with fallback to default
 */
export function getToolConfig(toolName: string): ToolDisplayConfig {
  return TOOL_CONFIGS[toolName] || TOOL_CONFIGS.Default;
}

/**
 * Check if a tool result should be hidden
 */
export function shouldHideToolResult(toolName: string, toolResult: any): boolean {
  const config = getToolConfig(toolName);

  if (!config.result) return false;

  // Hidden/success-only configs suppress noisy successful output, but errors
  // still need to be visible so failed tool calls are diagnosable.
  if (toolResult?.isError) return false;

  // Always hidden
  if (config.result.hidden) return true;

  // Hide on success only
  if (config.result.hideOnSuccess && toolResult) {
    return true;
  }

  return false;
}
