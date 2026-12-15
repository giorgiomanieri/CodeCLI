import { useCallback, useSyncExternalStore } from 'react';

import type { ShellInputBridge, TuiMods } from '@/shared/types';

const NO_SUBSCRIPTION = () => undefined;

/** Used by the TerminalMods views: what Claude Code's mods draw on the hidden terminal, null while unknown. */
export function useTerminalMods(bridge: ShellInputBridge | null): TuiMods | null {
  const subscribe = useCallback(
    (listener: () => void) => bridge?.subscribe(listener) ?? NO_SUBSCRIPTION,
    [bridge],
  );
  return useSyncExternalStore(subscribe, () => bridge?.getTuiMods?.() ?? null);
}
