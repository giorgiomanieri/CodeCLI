import { api } from '@/shared/api';

/** Enough for a large screen; a photo straight from a phone would weigh on every device that opens the app. */
const MAX_SIDE = 2560;

/** The picture as WebP, no larger than a screen. Rejects when the file is not a picture. */
async function toBackgroundFile(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const scale = Math.min(1, MAX_SIDE / Math.max(picture.naturalWidth, picture.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
    canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/webp', 0.85); });
    if (!blob) throw new Error('The picture could not be converted.');
    // A browser without WebP encoding answers with a PNG.
    return new File([blob], `chat-background.${blob.type === 'image/webp' ? 'webp' : 'png'}`, { type: blob.type });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Stores a picture for the chat's background and returns its name in the assets folder. Used by ChatBackgroundControls. */
export async function uploadChatBackground(file: File): Promise<string> {
  const formData = new FormData();
  formData.append('files', await toBackgroundFile(file));
  const response = await api.assets.uploadFiles(formData);
  if (!response.ok) throw new Error(`Upload failed with status ${response.status}.`);
  const { attachments } = await response.json() as { attachments: Array<{ path: string }> };
  const name = attachments[0]?.path.split('/').pop();
  if (!name) throw new Error('The server did not name the stored picture.');
  return name;
}
