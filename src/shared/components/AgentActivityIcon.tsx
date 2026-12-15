import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { BellRingIcon, CogIcon, PenLineIcon } from 'lucide-react';

import type { AgentActivity } from '@/shared/types';

type AgentActivityIconProps = {
  activity: AgentActivity;
  size?: 'sm' | 'md';
  /** The tool the agent runs, shown beside the icon for `tool`. */
  toolName?: string;
  /** When the state began (ms since the epoch); the seconds of a tool count from it, or from when the icon appeared. */
  since?: number;
  /** Writes the label beside the icon (the chat, where a phone has no hover); the sidebar keeps the icon alone. */
  showLabel?: boolean;
  /** Counts the seconds of a running tool; off in the sidebar, whose rows show no timer. */
  showSeconds?: boolean;
};

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeToReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(REDUCED_MOTION_QUERY).matches;

function useToolSeconds(active: boolean, since?: number): number {
  const [mountedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  // The server's clock can run ahead of this device's (a phone on the LAN): count from here then.
  const origin = since !== undefined && since <= mountedAt ? since : mountedAt;
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return Math.max(0, Math.floor((now - origin) / 1000));
}

/**
 * The agent's state as a small animated icon: three pulsing dots (thinking), a
 * pen that writes, a slowly turning gear with the tool's name and seconds, a
 * swinging bell in the accent colour (waiting for the person). Idle shows
 * nothing. With reduced motion the icons stand still.
 */
export default function AgentActivityIcon({ activity, size = 'md', toolName, since, showLabel = false, showSeconds = true }: AgentActivityIconProps) {
  const { t } = useTranslation('chat');
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  const seconds = useToolSeconds(activity === 'tool' && showSeconds, since);

  if (activity === 'idle') return null;

  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  const dotSize = size === 'sm' ? 'h-1 w-1' : 'h-1.5 w-1.5';
  const motion = (className: string) => (reducedMotion ? '' : className);

  const label = activity === 'thinking'
    ? t('agentActivity.thinking')
    : activity === 'writing'
      ? t('agentActivity.writing')
      : activity === 'tool'
        ? (toolName ? t('agentActivity.tool', { tool: toolName }) : t('agentActivity.toolUnknown'))
        : t('agentActivity.waiting');

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-activity={activity}
      className={`inline-flex items-center gap-1.5 ${size === 'sm' ? 'text-xs' : 'text-sm'} ${activity === 'waiting' ? 'text-primary' : 'text-muted-foreground'}`}
    >
      {activity === 'thinking' && (
        <span className="inline-flex items-center gap-0.5" aria-hidden>
          {[0, 1, 2].map((index) => (
            <span
              key={index}
              className={`${dotSize} rounded-full bg-current ${motion('animate-pulse')}`}
              style={reducedMotion ? undefined : { animationDelay: `${index * 200}ms` }}
            />
          ))}
        </span>
      )}
      {activity === 'writing' && <PenLineIcon className={`${iconSize} ${motion('agent-activity-write')}`} aria-hidden />}
      {activity === 'tool' && (
        <>
          <CogIcon className={`${iconSize} ${motion('agent-activity-gear')}`} aria-hidden />
          <span aria-hidden>{[toolName, showSeconds && `${seconds} s`].filter(Boolean).join(' · ')}</span>
        </>
      )}
      {activity === 'waiting' && <BellRingIcon className={`${iconSize} ${motion('agent-activity-bell')}`} aria-hidden />}
      {showLabel && activity !== 'tool' && <span aria-hidden>{label}</span>}
    </span>
  );
}
