import { useEffect, useRef } from 'react';

/** What the Android app puts in its page for the photos shared with it from other apps (android: SharedPhotos.kt). */
type ShareBridge = { postMessage: (message: string) => void; onmessage: ((event: { data: string }) => void) | null };
type SharedPhoto = { name: string; type: string; data: string; remaining: number };

/**
 * Used by SharePhotosDialog: receives the photos the person shares with the
 * Android app, which keeps them until the page says it is there. Does nothing
 * outside the Android app.
 */
export function usePhoneShare(onFiles: (files: File[]) => void): void {
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  useEffect(() => {
    const bridge = (window as { codecliShare?: ShareBridge }).codecliShare;
    if (!bridge) return undefined;
    let files: File[] = [];
    bridge.onmessage = (event) => {
      const photo = JSON.parse(event.data) as SharedPhoto;
      // Empty when the phone could not read it.
      if (photo.data) {
        files.push(new File([Uint8Array.from(atob(photo.data), (char) => char.charCodeAt(0))], photo.name, { type: photo.type }));
      }
      if (photo.remaining > 0) return;
      if (files.length > 0) onFilesRef.current(files);
      files = [];
    };
    bridge.postMessage('ready');
    return () => {
      bridge.onmessage = null;
      bridge.postMessage('gone');
    };
  }, []);
}
