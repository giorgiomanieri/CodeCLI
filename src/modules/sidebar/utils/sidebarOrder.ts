/**
 * The order of the sidebar's projects and sessions, held still until the person asks for a new one.
 *
 * A session's activity changes all the time while it works, and rows that move on their own are hard
 * to follow and to click. So each row is sorted by the time it had when it first got its place. Only
 * the sort entries of the sidebar's menu forget those times; a reload keeps them.
 */

type SidebarOrder = {
  /** When the person last asked for an order, in epoch milliseconds. */
  takenAt: number;
  /** The time each row is sorted by, by session id or `project:` id. */
  times: Record<string, number>;
};

/** Per device on purpose: a phone and a PC each keep their own order. */
const STORAGE_KEY = 'sidebar-order';

function readStored(): SidebarOrder {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<SidebarOrder> | null;
    if (typeof stored?.takenAt === 'number' && typeof stored.times === 'object' && stored.times !== null) {
      return { takenAt: stored.takenAt, times: stored.times };
    }
  } catch {
    // Unreadable storage counts as no order yet.
  }
  return { takenAt: Date.now(), times: {} };
}

let order = readStored();
let isSaveScheduled = false;
const listeners = new Set<() => void>();

// A first listing places many rows at once: they are saved together.
function scheduleSave(): void {
  if (isSaveScheduled) return;
  isSaveScheduled = true;
  queueMicrotask(() => {
    isSaveScheduled = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(order));
    } catch {
      // The order still holds until the window closes.
    }
  });
}

/** The time a row is sorted by: the one given the first time it is asked for, whatever it becomes later. */
export function getSortTime(rowId: string, time: number): number {
  const known = order.times[rowId];
  if (typeof known === 'number') return known;
  // A row without a date yet gets its place when it has one.
  if (!Number.isFinite(time) || time <= 0) return 0;
  order.times[rowId] = time;
  scheduleSave();
  return time;
}

/** Whether a row with this sort time appeared after the order was taken. */
export const isNewInOrder = (sortTime: number): boolean => sortTime > order.takenAt;

/** Sorts the sidebar by what every row is now. Called by the sort entries of SidebarHeader's menu. */
export function takeNewSidebarOrder(): void {
  order = { takenAt: Math.max(Date.now(), order.takenAt + 1), times: {} };
  scheduleSave();
  listeners.forEach((listener) => listener());
}

export const subscribeToSidebarOrder = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
/** Identifies the current order: lists sorted under another one are out of date. */
export const getSidebarOrderTakenAt = (): number => order.takenAt;
