import type { ChatImage } from '@/shared/types';

/** A picture the composer uploaded: the terminal takes it as a plain path inside the message, its spaces escaped. */
const STORED_IMAGE = /(^|\s)((?:[A-Za-z]:|\/)(?:\\ |[^\s])*?[\\/]\.(?:codecli|cloudcli)[\\/]assets[\\/](?:\\ |[^\s\\/])+\.(?:png|jpe?g|gif|webp|bmp|svg|avif))(?=\s|$)/gi;

/** Splits a user's message into its text and the uploaded pictures it names by path. Used by MessageComponent to draw them as thumbnails. */
export function splitStoredImages(content: string): { text: string; images: ChatImage[] } {
  const images: ChatImage[] = [];
  const text = content.replace(STORED_IMAGE, (_match, _before: string, escapedPath: string) => {
    const path = escapedPath.replace(/\\ /g, ' ');
    // Stored as "<time>-<random>-<original name>".
    const name = (path.split(/[\\/]/).pop() ?? path).replace(/^\d+-\d+-/, '');
    images.push({ path, name });
    return '';
  });
  return images.length > 0 ? { text: text.trim(), images } : { text: content, images };
}
