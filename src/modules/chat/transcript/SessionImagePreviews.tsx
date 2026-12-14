import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react';

import { api } from '@/shared/api';
import { useOptionalUiPreferences } from '@/shared/context/UiPreferencesContext';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';

type ImageSource = { url: string | null; failed: boolean };
type LoadedImage = { path: string; url: string };

/**
 * Fetches every path as a blob through the session images route (a bare
 * <img src> cannot carry the auth header) and exposes object URLs, keyed by
 * path. A path missing from the map is still loading.
 */
function useSessionImageSources(sessionId: string, paths: string[]): Record<string, ImageSource> {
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
          const response = await api.sessionImage(sessionId, imagePath, { signal: controller.signal });
          if (!response.ok) {
            settle(imagePath, { url: null, failed: true });
            return;
          }
          const url = URL.createObjectURL(await response.blob());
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
  }, [requestKey, sessionId]);

  return loaded.key === requestKey ? loaded.sources : {};
}

/** Fullscreen view of one image of the strip, stepping to its neighbours with the arrows or the arrow keys. */
function ImageGalleryLightbox({ images, index, onIndexChange, onClose }: {
  images: LoadedImage[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('chat');
  const count = images.length;
  const step = useCallback(
    (delta: number) => onIndexChange((index + delta + count) % count),
    [count, index, onIndexChange],
  );

  useEffect(() => {
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowRight' && count > 1) {
        event.stopPropagation();
        step(1);
      } else if (event.key === 'ArrowLeft' && count > 1) {
        event.stopPropagation();
        step(-1);
      }
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [count, onClose, step]);

  const image = images[index];
  if (!image) {
    return null;
  }
  const arrowClass = 'absolute top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20';

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-black/80 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={image.path}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={t('misc.closeImagePreview')}
        className="absolute right-4 top-4 rounded-full bg-white/10 p-2 text-white transition-colors hover:bg-white/20"
      >
        <X className="h-5 w-5" />
      </button>
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); step(-1); }}
            aria-label={t('imagePreviews.previous')}
            className={`${arrowClass} left-4`}
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); step(1); }}
            aria-label={t('imagePreviews.next')}
            className={`${arrowClass} right-4`}
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      )}
      <img
        src={image.url}
        alt={image.path}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[84vh] max-w-[88vw] rounded-lg object-contain shadow-2xl"
      />
      <div className="max-w-[88vw] truncate text-xs text-white/80" onClick={(event) => event.stopPropagation()}>
        {count > 1 && <span className="mr-2 font-medium">{t('imagePreviews.counter', { current: index + 1, total: count })}</span>}
        <span title={image.path}>{image.path}</span>
      </div>
    </div>,
    document.body,
  );
}

/** The strip itself; mounted only when there is a session to fetch from and the preference is on. */
function SessionImageStrip({ sessionId, paths }: { sessionId: string; paths: string[] }) {
  const { t } = useTranslation('chat');
  const sources = useSessionImageSources(sessionId, paths);
  // Which loaded image the lightbox shows, or null while it is closed.
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const closeLightbox = useCallback(() => setOpenIndex(null), []);

  const loadedImages: LoadedImage[] = paths.flatMap((imagePath) => {
    const url = sources[imagePath]?.url;
    return url ? [{ path: imagePath, url }] : [];
  });

  return (
    <>
      <div role="group" aria-label={t('imagePreviews.label')} className="mt-3 flex flex-wrap items-start gap-2">
        {paths.map((imagePath) => {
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
            <button
              key={imagePath}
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
          );
        })}
      </div>
      {openIndex !== null && loadedImages.length > 0 && (
        <ImageGalleryLightbox
          images={loadedImages}
          index={Math.min(openIndex, loadedImages.length - 1)}
          onIndexChange={setOpenIndex}
          onClose={closeLightbox}
        />
      )}
    </>
  );
}

/**
 * Thumbnails of the images a reply or tool call names, side by side so a
 * before and an after can be compared, each opening a larger view. Images
 * inside and outside the project both load through the session images route,
 * which only serves files the session's transcript names.
 *
 * Rendered by chat's MessageComponent under a finished assistant row. Draws
 * nothing outside a session or when "Image previews in chat" is off.
 */
export default function SessionImagePreviews({ paths }: { paths: string[] }) {
  const sessionId = useTranscriptSessionId();
  const preferences = useOptionalUiPreferences();
  if (!sessionId || paths.length === 0 || preferences?.chatImagePreviews === false) {
    return null;
  }
  return <SessionImageStrip sessionId={sessionId} paths={paths} />;
}
