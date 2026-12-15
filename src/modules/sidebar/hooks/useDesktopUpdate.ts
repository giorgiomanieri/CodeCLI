import { useEffect, useState } from 'react';

/** What electron/appUpdater.js tells: `version` is the newer one, `progress` goes from 0 to 1 during a download. */
export type DesktopUpdateState = {
  version: string | null;
  currentVersion: string;
  isBusy: boolean;
  progress: number | null;
};

type DesktopUpdates = {
  getState(): Promise<DesktopUpdateState | null>;
  check(): void;
  onChanged(callback: (state: DesktopUpdateState | null) => void): () => void;
};

const getDesktopUpdates = () => (window as Window & { codecliDesktopUpdates?: DesktopUpdates }).codecliDesktopUpdates;

/** The installed desktop app's updates. The state is null in a browser, on a phone and in a checkout. */
export function useDesktopUpdate() {
  const [state, setState] = useState<DesktopUpdateState | null>(null);

  useEffect(() => {
    const updates = getDesktopUpdates();
    if (!updates) return undefined;
    let hasChanged = false;
    const stop = updates.onChanged((next) => {
      hasChanged = true;
      setState(next);
    });
    updates.getState().then((initial) => {
      if (!hasChanged) setState(initial);
    }).catch(() => {});
    return () => {
      hasChanged = true;
      stop();
    };
  }, []);

  return { state, check: () => getDesktopUpdates()?.check() };
}
