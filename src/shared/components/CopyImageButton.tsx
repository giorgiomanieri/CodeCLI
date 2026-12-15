import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, X } from 'lucide-react';

/** Redraws any picture as PNG, the one image type every clipboard takes. */
async function toPng(src: string): Promise<Blob> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  // An SVG without a size of its own reports none.
  canvas.width = image.naturalWidth || 1024;
  canvas.height = image.naturalHeight || 1024;
  canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be drawn.'))), 'image/png');
  });
}

async function copyImage(src: string): Promise<boolean> {
  // Absent on a page opened over plain http from another device: browsers only allow it on a secure one.
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return false;
  try {
    // Handed over as a promise: Safari drops the click's permission while the picture is being drawn.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(src) })]);
    return true;
  } catch {
    return false;
  }
}

/** Copies the picture itself, to paste in any program. Used by ImageZoomViewer and by the chat's thumbnails. */
export default function CopyImageButton({ src, className, iconClassName = 'h-5 w-5' }: { src: string; className?: string; iconClassName?: string }) {
  const { t } = useTranslation('chat');
  // How the last copy went, shown for a moment.
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);

  useEffect(() => {
    if (!result) return undefined;
    const timer = setTimeout(() => setResult(null), result === 'copied' ? 1500 : 5000);
    return () => clearTimeout(timer);
  }, [result]);

  const label = t(result === 'copied' ? 'imageZoom.copied' : result === 'failed' ? 'imageZoom.copyFailed' : 'imageZoom.copy');
  const Icon = result === 'copied' ? Check : result === 'failed' ? X : Copy;
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void copyImage(src).then((copied) => setResult(copied ? 'copied' : 'failed'));
      }}
      aria-label={label}
      title={label}
      className={className}
    >
      <Icon className={iconClassName} aria-hidden />
      {result === 'failed' && <span role="alert" className="ml-1 max-w-56 text-xs">{label}</span>}
    </button>
  );
}
