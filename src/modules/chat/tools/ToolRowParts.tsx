import type { LucideIcon } from 'lucide-react';
import {
  Bot,
  ClipboardList,
  FileText,
  Globe,
  ListTodo,
  MessageCircleQuestion,
  PencilLine,
  Search,
  SquareTerminal,
  Wrench,
} from 'lucide-react';

import { cn } from '@/shared/utils';
import { formatToolDuration, type ToolCategory } from '@/modules/chat/tools/toolRowMeta';

/**
 * The pieces every compact tool row shares: the icon for the kind of tool and
 * how long the call took. Used by CollapsibleSection, OneLineDisplay,
 * BashCommandDisplay and ToolGroupContainer so a transcript of mixed tools
 * reads as one list.
 */

const CATEGORY_ICONS: Record<ToolCategory, LucideIcon> = {
  edit: PencilLine,
  read: FileText,
  search: Search,
  web: Globe,
  bash: SquareTerminal,
  todo: ListTodo,
  task: ListTodo,
  agent: Bot,
  plan: ClipboardList,
  question: MessageCircleQuestion,
  default: Wrench,
};

export function ToolRowIcon({ category, className }: { category?: string; className?: string }) {
  const Icon = CATEGORY_ICONS[(category as ToolCategory) || 'default'] ?? CATEGORY_ICONS.default;
  return <Icon aria-hidden="true" className={cn('h-3.5 w-3.5 flex-shrink-0 text-muted-foreground/70', className)} />;
}

export function ToolDuration({ durationMs, className }: { durationMs?: number; className?: string }) {
  if (durationMs === undefined) return null;
  return (
    <span className={cn('flex-shrink-0 text-[11px] tabular-nums text-muted-foreground/70', className)}>
      {formatToolDuration(durationMs)}
    </span>
  );
}
