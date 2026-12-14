import { useState } from 'react';

import type { ShellInputBridge } from '@/shared/types';

/** How long the composer waits for a closed terminal to come back before giving up. */
const ENSURE_READY_TIMEOUT_MS = 20000;

/** Builds a bridge that starts with no terminal attached. Exported for the bridge's own test. */
export function createShellInputBridge(): ShellInputBridge {
  // The function that writes to the terminal while one is attached; the single
  // source of truth for `isReady`, so there is no separate flag to drift.
  let currentSender: ((data: string) => boolean) | null = null;
  const listeners = new Set<() => void>();
  let resumeHandler: (() => void) | null = null;

  const notify = () => listeners.forEach((listener) => listener());

  return {
    attach(sender) {
      currentSender = sender;
      notify();
      return () => {
        // A replaced sender's late detach must not unplug the sender that replaced it.
        if (currentSender === sender) {
          currentSender = null;
          notify();
        }
      };
    },
    send(data) {
      return currentSender ? currentSender(data) : false;
    },
    isReady: () => currentSender !== null,
    setResumeHandler(handler) {
      resumeHandler = handler;
      return () => {
        if (resumeHandler === handler) {
          resumeHandler = null;
        }
      };
    },
    ensureReady(timeoutMs = ENSURE_READY_TIMEOUT_MS) {
      if (currentSender) {
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        const finish = (ready: boolean) => {
          window.clearTimeout(timer);
          listeners.delete(onChange);
          resolve(ready);
        };
        const onChange = () => {
          if (currentSender) {
            finish(true);
          }
        };
        const timer = window.setTimeout(() => finish(false), timeoutMs);
        listeners.add(onChange);
        resumeHandler?.();
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Used by the workspace main region to share one terminal-input bridge between the Shell and the chat composer. */
export function useShellInputBridge(): ShellInputBridge {
  // A state initializer, not useMemo: React may discard a memo, which would
  // leave the Shell's sender attached to a bridge the chat no longer holds.
  const [bridge] = useState(createShellInputBridge);
  return bridge;
}
