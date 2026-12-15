import { useState } from 'react';

import type { ShellInputBridge, TerminalDeliveryOutcome, TuiMods, TuiMouseAction, TuiState } from '@/shared/types';

/** How long the composer waits for a closed terminal to come back before giving up. */
const ENSURE_READY_TIMEOUT_MS = 20000;

/** Builds a bridge that starts with no terminal attached. Exported for the bridge's own test. */
export function createShellInputBridge(): ShellInputBridge {
  // The function that writes to the terminal while one is attached; the single
  // source of truth for `isReady`, so there is no separate flag to drift.
  let currentSender: ((data: string) => boolean) | null = null;
  // The acknowledged write of the same terminal, when it has one.
  let currentDeliverer: ((data: string) => Promise<boolean | TerminalDeliveryOutcome>) | null = null;
  // The screen of the same terminal: what it shows, and how to answer its dialogs.
  let tuiState: TuiState | null = null;
  let dialogAnswerer: ((dialogId: string, optionIndex: number | null) => Promise<boolean>) | null = null;
  // What the mods draw on that screen, and how to press it.
  let tuiMods: TuiMods | null = null;
  let mouseSender: ((col: number, row: number, action: TuiMouseAction) => void) | null = null;
  const listeners = new Set<() => void>();
  let resumeHandler: (() => void) | null = null;

  const notify = () => listeners.forEach((listener) => listener());

  async function deliverWithOutcome(data: string): Promise<TerminalDeliveryOutcome> {
    const sender = currentSender;
    if (!sender) {
      return 'not-sent';
    }
    let outcome: TerminalDeliveryOutcome;
    try {
      const answer = currentDeliverer ? await currentDeliverer(data) : sender(data);
      outcome = answer === true ? 'delivered' : answer === false ? 'refused' : answer;
    } catch {
      outcome = 'refused';
    }
    // Refused: the terminal behind this sender is gone even if its exit notice
    // is still on its way, so stop counting it as ready. A dialog in the TUI or
    // a late answer leaves the same live terminal attached.
    if ((outcome === 'refused' || outcome === 'not-sent') && currentSender === sender) {
      currentSender = null;
      currentDeliverer = null;
      notify();
    }
    return outcome;
  }

  return {
    attach(sender, deliverer) {
      currentSender = sender;
      currentDeliverer = deliverer ?? null;
      notify();
      return () => {
        // A replaced sender's late detach must not unplug the sender that replaced it.
        if (currentSender === sender) {
          currentSender = null;
          currentDeliverer = null;
          notify();
        }
      };
    },
    send(data) {
      return currentSender ? currentSender(data) : false;
    },
    async deliver(data) {
      return (await deliverWithOutcome(data)) === 'delivered';
    },
    deliverWithOutcome,
    attachScreen(answerDialog, sendMouse) {
      dialogAnswerer = answerDialog;
      mouseSender = sendMouse ?? null;
      tuiMods = null;
      tuiState = { ready: false, dialog: null };
      return {
        update(state) {
          if (dialogAnswerer !== answerDialog) return;
          tuiState = state;
          notify();
        },
        updateMods(mods) {
          if (dialogAnswerer !== answerDialog) return;
          tuiMods = mods;
          notify();
        },
        detach() {
          if (dialogAnswerer !== answerDialog) return;
          dialogAnswerer = null;
          mouseSender = null;
          tuiMods = null;
          tuiState = null;
          notify();
        },
      };
    },
    getTuiState: () => tuiState,
    getTuiMods: () => tuiMods,
    sendTuiMouse: (col, row, action) => mouseSender?.(col, row, action),
    answerDialog: (dialogId, optionIndex) => dialogAnswerer?.(dialogId, optionIndex) ?? Promise.resolve(false),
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
