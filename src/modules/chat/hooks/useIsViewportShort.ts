import { useSyncExternalStore } from 'react';

/** Below this a phone's on-screen keyboard is open, or the phone is a very small one. */
const SHORT_VIEWPORT_HEIGHT = 600;

function subscribe(onChange: () => void): () => void {
  window.visualViewport?.addEventListener('resize', onChange);
  window.addEventListener('resize', onChange);
  return () => {
    window.visualViewport?.removeEventListener('resize', onChange);
    window.removeEventListener('resize', onChange);
  };
}

const getSnapshot = (): boolean => (window.visualViewport?.height ?? window.innerHeight) < SHORT_VIEWPORT_HEIGHT;

/** Used by ChatComposer and MobileOpenQuestion to leave the transcript some room while the keyboard is open. */
export function useIsViewportShort(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot);
}
