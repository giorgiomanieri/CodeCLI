import { useEffect, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '@/shared/api';
import ImageZoomViewer from '@/shared/components/ImageZoomViewer';
import { cn } from '@/shared/utils';
import { useMarkdownWorkspaceProjectId } from '@/modules/chat/context/MarkdownWorkspaceContext';
import { useTranscriptSessionId } from '@/modules/chat/context/TranscriptSessionContext';
import { isThisComputer, revealInFileManager } from '@/modules/chat/utils/revealPath';

const FAILURE_MS = 4000;
/** The types the session images route serves. */
const IMAGE_PATH = /\.(?:png|jpe?g|gif|webp)$/i;


type FilePathCodeProps = { path: string; className: string; children?: ReactNode };

/**
 * A path in a message: a click opens an image in the viewer, from any device,
 * and shows any other file in the file manager. From another device those stay
 * plain code. Rendered by Markdown for inline code.
 */
export default function FilePathCode({ path, className, children }: FilePathCodeProps) {
  const { t } = useTranslation('chat');
  const projectId = useMarkdownWorkspaceProjectId();
  const sessionId = useTranscriptSessionId();
  const [hasFailed, setHasFailed] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const isImage = Boolean(sessionId) && IMAGE_PATH.test(path);
  const canReveal = isThisComputer();

  useEffect(() => () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);

  useEffect(() => {
    if (!hasFailed) return undefined;
    const timer = setTimeout(() => setHasFailed(false), FAILURE_MS);
    return () => clearTimeout(timer);
  }, [hasFailed]);

  if (!canReveal && !isImage) return <code className={className}>{children}</code>;

  /** False when the image cannot be served: not there, too large, or not in the saved conversation yet. */
  const showImage = async (): Promise<boolean> => {
    if (!isImage || !sessionId) return false;
    try {
      const response = await api.sessionImage(sessionId, path);
      if (!response.ok) return false;
      setImageUrl(URL.createObjectURL(await response.blob()));
      return true;
    } catch {
      return false;
    }
  };

  const reveal = async () => {
    setHasFailed(false);
    setHasFailed(!await revealInFileManager(path, projectId));
  };

  const open = async (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault();
    // Dragging over the path to copy it ends in a click too.
    if (event.type === 'click' && window.getSelection()?.isCollapsed === false) return;
    if (await showImage()) return;
    if (canReveal) await reveal();
    else setHasFailed(true);
  };

  return (
    <>
      {/* Not a <button>, which would not wrap a long path with the text around it. */}
      <code
        role="button"
        tabIndex={0}
        title={t(isImage ? 'filePath.preview' : 'filePath.show')}
        className={cn(className, '[cursor:pointer] text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-blue-400')}
        onClick={(event) => void open(event)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') void open(event);
        }}
      >
        {children}
      </code>
      {hasFailed && <span role="status" className="ml-1 text-xs text-destructive">{t('filePath.notFound')}</span>}
      {imageUrl && (
        <ImageZoomViewer
          open
          src={imageUrl}
          alt={path}
          onClose={() => setImageUrl(null)}
          caption={(
            <div className="flex items-center">
              <span className="truncate" title={path}>{path}</span>
              {canReveal && (
                <button type="button" className="ml-3 shrink-0 underline hover:text-white" onClick={() => void reveal()}>
                  {t('filePath.show')}
                </button>
              )}
            </div>
          )}
        />
      )}
    </>
  );
}
