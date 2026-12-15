const QUICK_RELOADS = 3;
const QUICK_RELOAD_MS = 1000;
const SLOW_RELOAD_MS = 30_000;
const MEMORY_MS = 5 * 60_000;

/**
 * Reloads a page whose process died, for instance when Windows ran out of
 * memory and closed it. Without this the window stays empty while the server
 * and the sessions go on behind it. A page that keeps dying is retried slowly.
 */
export function recoverRenderer(webContents, { now = Date.now, schedule = setTimeout, log = console.error } = {}) {
  let crashes = [];
  webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    if (reason === 'clean-exit') return;
    crashes = [...crashes.filter((time) => now() - time < MEMORY_MS), now()];
    log(`[Window] page process gone (${reason}, ${exitCode}), reloading`);
    schedule(() => {
      if (!webContents.isDestroyed()) webContents.reload();
    }, crashes.length <= QUICK_RELOADS ? QUICK_RELOAD_MS : SLOW_RELOAD_MS);
  });
}
