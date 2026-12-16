import type { Project, ProjectSession, SessionTab } from '@/shared/types';
import { getSessionTitle } from '@/shared/utils';

// The sessions pinned to the tabs of the header. The sidebar pins and unpins them, the workspace shows them.

/** Per device on purpose: a phone and a PC each keep their own tabs. */
const STORAGE_KEY = 'session-tabs';

const isTab = (value: unknown): value is SessionTab =>
  typeof value === 'object' && value !== null
  && ['id', 'title', 'provider', 'projectId', 'projectName'].every((key) => typeof (value as Record<string, unknown>)[key] === 'string');

function readStored(): SessionTab[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { tabs?: unknown } | null;
    return Array.isArray(stored?.tabs) ? stored.tabs.filter(isTab) : [];
  } catch {
    return [];
  }
}

let tabs = readStored();
const listeners = new Set<() => void>();

function update(next: SessionTab[]): void {
  tabs = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ tabs }));
  } catch {
    // The tabs still work until the window closes; only their memory is lost.
  }
  listeners.forEach((listener) => listener());
}

export const subscribeToSessionTabs = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getSessionTabs = (): SessionTab[] => tabs;

export const toSessionTab = (session: ProjectSession, project: Project): SessionTab => ({
  id: session.id,
  title: getSessionTitle(session),
  provider: session.__provider ?? 'claude',
  projectId: project.projectId,
  projectName: project.displayName,
  model: typeof session.model === 'string' ? session.model : undefined,
});

/** Gives the session a tab, after the others. Only the person asks for it: no session gets one by itself. */
export function pinSessionTab(session: SessionTab): void {
  if (!tabs.some((tab) => tab.id === session.id)) update([...tabs, session]);
}

/** Takes the session off the tabs; the session itself goes on. */
export function unpinSessionTab(id: string): void {
  if (tabs.some((tab) => tab.id === id)) update(tabs.filter((tab) => tab.id !== id));
}

/** Brings new names, projects and models to the tabs there are. Sessions without a tab are left out. */
export function refreshSessionTabs(sessions: SessionTab[]): void {
  const fresh = new Map(sessions.map((session) => [session.id, session]));
  const next = tabs.map((tab) => {
    const session = fresh.get(tab.id);
    return session ? { ...session, model: session.model ?? tab.model } : tab;
  });
  if (JSON.stringify(next) !== JSON.stringify(tabs)) update(next);
}

/** Puts a tab where another one is. */
export function moveSessionTab(id: string, targetId: string): void {
  const from = tabs.findIndex((tab) => tab.id === id);
  const to = tabs.findIndex((tab) => tab.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  const next = [...tabs];
  next.splice(to, 0, ...next.splice(from, 1));
  update(next);
}

/** Reads the stored tabs again. Only for the tests, whose storage changes under the module. */
export function reloadSessionTabs(): void {
  tabs = readStored();
}
