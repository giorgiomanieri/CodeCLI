import type { LLMProvider } from '@/shared/types';

/** What a tab shows, kept with it: its session may be on a page of the sidebar that is not loaded. */
export type SessionTab = {
  id: string;
  title: string;
  provider: LLMProvider;
  projectId: string;
  projectName: string;
  /** The model the session last ran on; known once its chat was open on this device. */
  model?: string;
};

type TabsState = {
  tabs: SessionTab[];
  /** Sessions closed while they worked: they get no tab again until they start anew. */
  dismissed: string[];
};

/** Per device on purpose: a phone and a PC each keep their own tabs. */
const STORAGE_KEY = 'session-tabs';

const isTab = (value: unknown): value is SessionTab =>
  typeof value === 'object' && value !== null
  && ['id', 'title', 'provider', 'projectId', 'projectName'].every((key) => typeof (value as Record<string, unknown>)[key] === 'string');

function readStored(): TabsState {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<TabsState> | null;
    return {
      tabs: Array.isArray(stored?.tabs) ? stored.tabs.filter(isTab) : [],
      dismissed: Array.isArray(stored?.dismissed) ? stored.dismissed.filter((id) => typeof id === 'string') : [],
    };
  } catch {
    return { tabs: [], dismissed: [] };
  }
}

let state = readStored();
const listeners = new Set<() => void>();

function update(next: TabsState): void {
  state = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The tabs still work until the window closes; only their memory is lost.
  }
  listeners.forEach((listener) => listener());
}

export const subscribeToSessionTabs = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getSessionTabs = (): SessionTab[] => state.tabs;

/** Gives these sessions a tab, after the others, or updates the one they have. */
export function openSessionTabs(sessions: SessionTab[], { isByPerson = false } = {}): void {
  const tabs = [...state.tabs];
  for (const session of sessions) {
    const index = tabs.findIndex((tab) => tab.id === session.id);
    if (index >= 0) tabs[index] = { ...session, model: session.model ?? tabs[index].model };
    else if (isByPerson || !state.dismissed.includes(session.id)) tabs.push(session);
  }
  const dismissed = isByPerson ? state.dismissed.filter((id) => !sessions.some((session) => session.id === id)) : state.dismissed;
  if (JSON.stringify([tabs, dismissed]) !== JSON.stringify([state.tabs, state.dismissed])) update({ tabs, dismissed });
}

/** `isActive`: the session is still at work, so nothing but the person brings its tab back. */
export function closeSessionTab(id: string, { isActive = false } = {}): void {
  update({
    tabs: state.tabs.filter((tab) => tab.id !== id),
    dismissed: isActive ? [...new Set([...state.dismissed, id])] : state.dismissed,
  });
}

/** Sessions that stopped working may get a tab again the next time they start. */
export function forgetDismissedTabs(ids: string[]): void {
  const dismissed = state.dismissed.filter((id) => !ids.includes(id));
  if (dismissed.length !== state.dismissed.length) update({ ...state, dismissed });
}

/** Puts a tab where another one is. */
export function moveSessionTab(id: string, targetId: string): void {
  const from = state.tabs.findIndex((tab) => tab.id === id);
  const to = state.tabs.findIndex((tab) => tab.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  const tabs = [...state.tabs];
  tabs.splice(to, 0, ...tabs.splice(from, 1));
  update({ ...state, tabs });
}

/** Reads the stored tabs again. Only for the tests, whose storage changes under the module. */
export function reloadSessionTabs(): void {
  state = readStored();
}
