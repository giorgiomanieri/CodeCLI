import { useEffect, useState } from 'react';

import { api } from '@/shared/api';
import type { ChatBackgroundSetting } from '@/shared/appearance';
import { cn } from '@/shared/utils';

/** The last picture loaded, kept so that opening another session does not fetch it again. */
let loaded: { image: string; url: string } | null = null;

/** Object URL of the picture; null while it loads or when the server no longer has it. */
function usePictureUrl(image: string | null): string | null {
  const [url, setUrl] = useState(loaded?.image === image ? loaded?.url ?? null : null);

  useEffect(() => {
    if (!image || loaded?.image === image) {
      setUrl(image ? loaded?.url ?? null : null);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await api.assets.image(image, { signal: controller.signal });
        const next = response.ok ? URL.createObjectURL(await response.blob()) : null;
        if (next) loaded = { image, url: next };
        if (!controller.signal.aborted) setUrl(next);
      } catch {
        if (!controller.signal.aborted) setUrl(null);
      }
    })();
    return () => controller.abort();
  }, [image]);

  return url;
}

type ChatBackgroundProps = { background: ChatBackgroundSetting; columnClassName?: string };

/**
 * The person's picture behind the chat, with the veil of the text column over
 * it. Its parent must be positioned and `isolate`. Rendered by ChatInterface
 * and, as a preview, by ChatBackgroundControls.
 */
export default function ChatBackground({ background, columnClassName = 'chat-content-width' }: ChatBackgroundProps) {
  const { image, imageTransparency, columnOpacity } = background;
  const url = usePictureUrl(image);
  if (!url) return null;

  return (
    <div aria-hidden data-chat-background="" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <div
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: `url("${url}")`, opacity: 1 - imageTransparency / 100 }}
      />
      <div className={cn('relative mx-auto h-full w-full bg-background', columnClassName)} style={{ opacity: columnOpacity / 100 }} />
    </div>
  );
}
