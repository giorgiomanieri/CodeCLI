import { useEffect, useState } from 'react';
import { FileIcon, PencilIcon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import ImageEditorDialog from '@/modules/chat/composer/ImageEditorDialog';
import ImageZoomViewer from '@/shared/components/ImageZoomViewer';

type ComposerAttachmentProps = {
  file: File;
  onRemove: () => void;
  /** Takes an edited image in the file's place. */
  onReplace: (edited: File) => void;
};

const formatFileSize = (size: number) => {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * Rendered by chat's ChatComposer for each pending attachment, showing its
 * thumbnail or file chip, its remove control and, for an image, the editor.
 */
const ComposerAttachment = ({ file, onRemove, onReplace }: ComposerAttachmentProps) => {
  const { t } = useTranslation('chat');
  // Whether the image editor is open on this attachment.
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState<string | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const isImage = file.type.startsWith('image/');

  useEffect(() => {
    if (!isImage) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isImage]);

  return (
    <div className="group relative max-w-full">
      {isImage ? (
        <button
          type="button"
          onClick={() => preview && setExpanded(true)}
          aria-label={t('misc.expandImage', { name: file.name })}
          className="block overflow-hidden rounded-xl border border-border/50 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/60"
        >
          {preview
            ? <img src={preview} alt={file.name} className="h-20 w-20 cursor-zoom-in object-cover" />
            : <div className="h-20 w-20 animate-pulse bg-muted" />}
        </button>
      ) : (
        <div className="flex h-20 w-56 max-w-full items-center gap-3 rounded-xl border border-border/50 bg-background/80 px-3 shadow-sm">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <FileIcon className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-foreground" title={file.name}>{file.name}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{formatFileSize(file.size)}</p>
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={onRemove}
        className="absolute -right-1.5 -top-1.5 rounded-full border border-border/40 bg-background/90 p-1 text-foreground shadow-sm backdrop-blur transition-opacity hover:bg-background focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
        aria-label={t('input.removeAttachment', { name: file.name })}
      >
        <XIcon className="h-3 w-3" aria-hidden />
      </button>
      {isImage && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="absolute bottom-1 right-1 rounded-full border border-border/40 bg-background/90 p-1.5 text-foreground shadow-sm backdrop-blur hover:bg-background"
          aria-label={t('imageEditor.edit', { name: file.name })}
          title={t('imageEditor.title')}
        >
          <PencilIcon className="h-3 w-3" aria-hidden />
        </button>
      )}
      {editing && (
        <ImageEditorDialog
          file={file}
          onCancel={() => setEditing(false)}
          onSave={(edited) => {
            setEditing(false);
            onReplace(edited);
          }}
        />
      )}
      {preview && (
        <ImageZoomViewer open={expanded} src={preview} alt={file.name} onClose={() => setExpanded(false)} />
      )}
    </div>
  );
};

export default ComposerAttachment;
