import type { ReactNode } from 'react';
import { Check, ExternalLink } from 'lucide-react';

import { cn } from '@/shared/utils';

/** Used by TailscalePanel and CloudflarePanel for a page of the service, which opens apart. */
export function ExternalPage({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
      {children}
      <ExternalLink className="h-3.5 w-3.5" aria-hidden />
    </a>
  );
}

/** Used by TailscalePanel and CloudflarePanel: one numbered step, which shows its content only when it is the one to do. */
export function RemoteAccessStep({ number, current, title, children }: { number: number; current: number; title: string; children?: ReactNode }) {
  const isDone = number < current;
  return (
    <li className={cn('flex gap-3 px-4 py-4', number > current && 'opacity-50')} aria-current={number === current ? 'step' : undefined}>
      <span
        className={cn(
          'flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold',
          isDone ? 'bg-green-600 text-white' : 'bg-muted text-foreground',
        )}
      >
        {isDone ? <Check className="h-3.5 w-3.5" aria-hidden /> : number}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="text-sm font-medium text-foreground">{title}</div>
        {number === current && children}
      </div>
    </li>
  );
}
