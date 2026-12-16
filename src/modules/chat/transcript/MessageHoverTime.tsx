type MessageHoverTimeProps = {
  /** Ready to show; nothing is drawn when the message has no readable time. */
  time: string;
  className?: string;
};

/**
 * When a message was written, shown while the pointer is on the message: the
 * row it belongs to carries `group/message`. Used by MessageComponent.
 */
export default function MessageHoverTime({ time, className = '' }: MessageHoverTimeProps) {
  if (!time) return null;
  return (
    <time
      data-testid="message-hover-time"
      className={`pointer-events-none whitespace-nowrap text-[11px] tabular-nums leading-4 text-muted-foreground opacity-0 transition-opacity group-hover/message:opacity-100 ${className}`}
    >
      {time}
    </time>
  );
}
