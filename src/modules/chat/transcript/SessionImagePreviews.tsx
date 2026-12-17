import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImageOff } from 'lucide-react';

import { api } from '@/shared/api';
import CopyImageButton from '@/shared/components/CopyImageButton';
import ImageZoomViewer from '@/shared/components/ImageZoomViewer';
import { useOptionalUiPreferences } from '@/shared/context/UiPreferencesContext';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';

type ImageSource = { url: string | null; failed: boolean };
type LoadedImage = { path: string; url: string };

/** Waits before asking again for an image of a question: the conversation that names it may still be on its way to the disk. */
const RETRY_DELAYS_MS = [500, 1500, 3000];

/**
 * Fetches every path as a blob through the session images route (a bare
 * <img src> cannot carry the auth header) and exposes object URLs, keyed by
 * path. A path missing from the map is still loading.
 */
function useSessionImageSources(sessionId: string, paths: string[], retryMissing: boolean): Record<string, ImageSource> {
  const requestKey = `${sessionId}\n${paths.join('\n')}`;
  // What each requested path resolved to, tagged with the request it answers
  // so a changed list reads as loading instead of showing the old images.
  const [loaded, setLoaded] = useState<{ key: string; sources: Record<string, ImageSource> }>({ key: '', sources: {} });

  useEffect(() => {
    const requestedPaths = requestKey.split('\n').slice(1);
    const controller = new AbortController();
    const objectUrls: string[] = [];

    const settle = (imagePath: string, source: ImageSource) => {
      setLoaded((previous) => ({
        key: requestKey,
        sources: { ...(previous.key === requestKey ? previous.sources : {}), [imagePath]: source },
      }));
    };

    for (const imagePath of requestedPaths) {
      void (async () => {
        try {
          const request = () => api.sessionImage(sessionId, imagePath, { signal: controller.signal });
          let response = await request();
          for (const delay of retryMissing ? RETRY_DELAYS_MS : []) {
            if (response.ok) break;
            await new Promise((resolve) => { setTimeout(resolve, delay); });
            if (controller.signal.aborted) return;
            response = await request();
          }
          if (!response.ok) {
            settle(imagePath, { url: null, failed: true });
            return;
          }
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          objectUrls.push(url);
          settle(imagePath, { url, failed: false });
        } catch (error) {
          if (!(error instanceof Error && error.name === 'AbortError')) {
            settle(imagePath, { url: null, failed: true });
          }
        }
      })();
    }

    return () => {
      controller.abort();
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [requestKey, retryMissing, sessionId]);

  return loaded.key === requestKey ? loaded.sources : {};
}

/** The strip itself; mounted only when there is a session to fetch from and the preference is on. */
function SessionImageStrip({ sessionId, paths, hideMissing, label, retryMissing }: { sessionId: string; paths: string[]; hideMissing: boolean; label?: string; retryMissing: boolean }) {
  const { t } = useTranslation('chat');
  const sources = useSessionImageSources(sessionId, paths, retryMissing);
  // Which loaded image the zoom viewer shows, or null while it is closed.
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const closeViewer = useCallback(() => setOpenIndex(null), []);

  const loadedImages: LoadedImage[] = paths.flatMap((imagePath) => {
    const url = sources[imagePath]?.url;
    return url ? [{ path: imagePath, url }] : [];
  });
  const count = loadedImages.length;
  const shownPaths = hideMissing ? paths.filter((imagePath) => !sources[imagePath]?.failed) : paths;
  const currentIndex = Math.min(openIndex ?? 0, Math.max(count - 1, 0));
  const current = loadedImages[currentIndex];

  if (shownPaths.length === 0) {
    return null;
  }

  return (
    <>
      {label && <p className="mt-3 text-xs text-muted-foreground">{label}</p>}
      <div role="group" aria-label={t('imagePreviews.label')} className="mt-3 flex flex-wrap items-start gap-2">
        {shownPaths.map((imagePath) => {
          const source = sources[imagePath];
          if (source?.failed) {
            return (
              <span
                key={imagePath}
                className="inline-flex max-w-64 items-center gap-1.5 rounded-md border border-border/60 bg-muted px-2 py-1 text-xs text-muted-foreground"
                title={imagePath}
              >
                <ImageOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="shrink-0">{t('imagePreviews.unavailable')}</span>
                <span className="truncate font-mono">{imagePath}</span>
              </span>
            );
          }
          if (!source?.url) {
            return <span key={imagePath} className="block h-36 w-48 animate-pulse rounded-xl border border-border/50 bg-muted" />;
          }
          const loadedIndex = loadedImages.findIndex((image) => image.path === imagePath);
          return (
            <div key={imagePath} className="group/image relative">
              <button
                type="button"
                onClick={() => setOpenIndex(loadedIndex)}
                aria-label={t('misc.expandImage', { name: imagePath })}
                title={imagePath}
                className="block overflow-hidden rounded-xl border border-border/50 bg-muted/30 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
              >
                <img
                  src={source.url}
                  alt={imagePath}
                  loading="lazy"
                  className="block h-36 w-auto max-w-64 cursor-zoom-in object-contain"
                />
              </button>
              <CopyImageButton src={source.url} iconClassName="h-3.5 w-3.5" className="absolute right-1.5 top-1.5 flex items-center rounded-md bg-black/60 p-1 text-white opacity-0 transition-opacity hover:bg-black/80 focus-visible:opacity-100 group-hover/image:opacity-100 touch:opacity-100" />
            </div>
          );
        })}
      </div>
      <ImageZoomViewer
        open={openIndex !== null && count > 0}
        src={current?.url ?? ''}
        alt={current?.path}
        onClose={closeViewer}
        onPrevious={count > 1 ? () => setOpenIndex((currentIndex + count - 1) % count) : undefined}
        onNext={count > 1 ? () => setOpenIndex((currentIndex + 1) % count) : undefined}
        caption={current && (
          <>
            {count > 1 && <span className="mr-2 font-medium">{t('imagePreviews.counter', { current: currentIndex + 1, total: count })}</span>}
            <span title={current.path}>{current.path}</span>
          </>
        )}
      />
    </>
  );
}

/**
 * Thumbnails of the images a reply or tool call names, side by side so a
 * before and an after can be compared, each opening a larger view. Images
 * inside and outside the project both load through the session images route,
 * which only serves files the session's transcript names.
 *
 * Rendered by chat's MessageComponent under a finished assistant row, and by
 * AskUserQuestionPanel under the question the images are about. Draws
 * nothing outside a session or when "Image previews in chat" is off.
 * `hideMissing` leaves out an image that is not there, for a tool call: its
 * output names files nobody meant to show. `label` is a line above the images,
 * gone with them; `retryMissing` asks again for an image not served yet.
 */
export default function SessionImagePreviews({ paths, hideMissing = false, label, retryMissing = false }: { paths: string[]; hideMissing?: boolean; label?: string; retryMissing?: boolean }) {
  const sessionId = useTranscriptSessionId();
  const preferences = useOptionalUiPreferences();
  if (!sessionId || paths.length === 0 || preferences?.chatImagePreviews === false) {
    return null;
  }
  return <SessionImageStrip sessionId={sessionId} paths={paths} hideMissing={hideMissing} label={label} retryMissing={retryMissing} />;
}
