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

/** What the Android app lends the page (android: WebClipboard.kt): it answers 'copied' or 'failed'. */
type ClipboardBridge = { postMessage: (message: string) => void; onmessage: ((event: { data: string }) => void) | null };

/** The base64 of a picture, without the data: URL's head. */
function toBase64(picture: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(picture);
  });
}

/** Android's WebView cannot put a picture on the clipboard: the app does it. */
async function copyThroughPhone(bridge: ClipboardBridge, src: string): Promise<boolean> {
  try {
    const data = await toBase64(await toPng(src));
    return await new Promise<boolean>((resolve) => {
      bridge.onmessage = (event) => resolve(event.data === 'copied');
      bridge.postMessage(JSON.stringify({ data }));
    });
  } catch {
    return false;
  }
}

async function copyImage(src: string): Promise<boolean> {
  const phone = (window as { codecliClipboard?: ClipboardBridge }).codecliClipboard;
  if (phone) return copyThroughPhone(phone, src);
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
