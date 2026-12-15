import type { Terminal } from '@xterm/xterm';

/** Below this the text is unreadable: a small screen then scrolls over the terminal instead. */
const MIN_SCALE = 0.6;

/** Whether the terminal is drawn at another device's size; a plain fit would then undo it. Used by useShellTerminal. */
export const isAtSharedSize = (container: HTMLElement) => container.dataset.sharedSize === 'true';

/**
 * Draws the terminal at the size it has on the server, which is the largest
 * attached screen's. Where that is more than this screen holds, the picture is
 * scaled down (and scrolls past MIN_SCALE); the other devices notice nothing.
 * Used by useShellConnection when the server tells the size.
 */
export function showAtSharedSize(
  terminal: Terminal,
  container: HTMLElement,
  shared: { cols: number; rows: number },
  own: { cols: number; rows: number } | undefined,
): void {
  if (terminal.cols !== shared.cols || terminal.rows !== shared.rows) {
    terminal.resize(shared.cols, shared.rows);
  }
  const element = terminal.element;
  if (!element) return;

  const isLarger = Boolean(own) && (shared.cols > own!.cols || shared.rows > own!.rows);
  if (!isLarger) {
    delete container.dataset.sharedSize;
    container.style.overflow = '';
    element.style.width = '';
    element.style.height = '';
    element.style.transform = '';
    element.style.transformOrigin = '';
    return;
  }
  // Cells are the same on both grids, so the ratio of the grids is the ratio of the pictures.
  const widthRatio = shared.cols / Math.max(own!.cols, 1);
  const heightRatio = shared.rows / Math.max(own!.rows, 1);
  const scale = Math.max(MIN_SCALE, Math.min(1, 1 / Math.max(widthRatio, heightRatio)));
  container.dataset.sharedSize = 'true';
  container.style.overflow = 'auto';
  element.style.width = `${Math.max(1, widthRatio) * 100}%`;
  element.style.height = `${Math.max(1, heightRatio) * 100}%`;
  element.style.transformOrigin = 'top left';
  element.style.transform = scale < 1 ? `scale(${scale})` : '';
  // The prompt is at the bottom of the screen.
  container.scrollTop = container.scrollHeight;
}
