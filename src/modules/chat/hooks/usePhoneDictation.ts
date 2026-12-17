import { useCallback } from 'react';

/** What the Android app puts in its page where the phone can write down speech (android: Dictation.kt). */
type DictationBridge = { postMessage: (message: string) => void; onmessage: ((event: { data: string }) => void) | null };

const readBridge = () => (window as { codecliDictation?: DictationBridge }).codecliDictation;

/**
 * Used by ChatComposer: dictation with the phone's own speech recognition, which
 * needs no voice service. Null outside the Android app and on a phone without one.
 */
export function usePhoneDictation(onTranscript?: (text: string) => void): (() => void) | null {
  const start = useCallback(() => {
    const bridge = readBridge();
    if (!bridge) return;
    bridge.onmessage = (event) => {
      // Empty when the person gave up.
      const text = event.data.trim();
      if (text) onTranscript?.(text);
    };
    bridge.postMessage('start');
  }, [onTranscript]);
  return onTranscript && readBridge() ? start : null;
}
