import fs from 'node:fs';
import path from 'node:path';

import type { CodaSession, CodaSnapshot, CodaTask, CodaTaskState } from '@/shared/types.js';

const MAX_TEXT = 300;
const MAX_TASKS = 50;
const STATES = new Set<CodaTaskState>(['inCorso', 'inCoda', 'inPausa']);
const PROJECT_FILE = 'progetto.json';
// In a folder of its own: whatever reads every *.json of the queue folder as a session never sees it.
const HIDDEN_FILE = path.join('nascoste', 'voci.json');
/** The source name of the project file's `utente` list among the hidden items. */
export const USER_WAITING_SOURCE = 'utente';

/** The "waiting for you" items the person removed with ✕, by source (a session id, or `utente`). */
type HiddenItems = Record<string, string[]>;

type KnownSession = { sessionId: string; name: string; archived: boolean };

/** The queue folder of a project, `<project>/.codecli/coda`. */
export function codaDirOf(projectPath: string): string {
  return path.join(projectPath, '.codecli', 'coda');
}

const text = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : '');
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean).slice(0, MAX_TASKS) : []);

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));

const toTasks = (value: unknown): CodaTask[] => {
  if (!Array.isArray(value)) return [];
  const tasks: CodaTask[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = text(row.id);
    const state = row.stato as CodaTaskState;
    if (!id || !STATES.has(state)) continue;
    tasks.push({ id, text: text(row.testo), state });
    if (tasks.length >= MAX_TASKS) break;
  }
  return tasks;
};

const readHidden = (dir: string): HiddenItems => {
  try {
    const raw = readJson(path.join(dir, HIDDEN_FILE));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Record<string, unknown>).map(([source, items]) => [source, texts(items)]));
  } catch {
    return {};
  }
};

/** Written whole and renamed into place, so a read never finds half a file. */
const writeHidden = (dir: string, hidden: HiddenItems): void => {
  const file = path.join(dir, HIDDEN_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(hidden, null, 2));
  fs.renameSync(temporary, file);
};

/**
 * Hides one "waiting for you" item of a session (or of the project's `utente` list) from the panel. The file of the
 * session stays as its session wrote it: an item hidden here stays hidden while the session keeps it, and is forgotten
 * once the session drops it. Used by the coda requests service.
 */
export function hideWaitingItem(projectPath: string, source: string, item: string): void {
  const dir = codaDirOf(projectPath);
  const hidden = readHidden(dir);
  const normalized = text(item);
  if (!normalized || hidden[source]?.includes(normalized)) return;
  hidden[source] = [...(hidden[source] ?? []), normalized];
  writeHidden(dir, hidden);
}

/**
 * Creates the project's queue folder with a `.gitignore` of `*`, so the queue never reaches a commit.
 * Returns the folder, or null when it cannot be written (the session starts anyway). Called before a session's queue rules are written.
 */
export function ensureCodaDir(projectPath: string): string | null {
  const dir = codaDirOf(projectPath);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const ignore = path.join(dir, '.gitignore');
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
    return dir;
  } catch (error) {
    console.warn('[WARN] Could not create the work queue folder:', (error as Error).message);
    return null;
  }
}

/**
 * Reads a project's queue: one entry per known session that has a file, in the order given, and the project file.
 * A file that is not JSON gives its session a one-line error and leaves the others alone. Used by the coda routes and requests.
 */
export function readCodaSnapshot(projectPath: string, sessions: KnownSession[]): CodaSnapshot {
  const dir = codaDirOf(projectPath);
  const hidden = readHidden(dir);
  // The hidden items still in their source; the others are forgotten, so the same text written again later shows.
  const stillHidden: HiddenItems = {};
  const keepVisible = (source: string, items: string[]): string[] => {
    const hiddenHere = new Set(hidden[source] ?? []);
    const shown = items.filter((item) => !hiddenHere.has(item));
    const kept = items.filter((item) => hiddenHere.has(item));
    if (kept.length > 0) stillHidden[source] = [...new Set(kept)];
    return shown;
  };
  const read: CodaSession[] = [];
  for (const known of sessions) {
    const file = path.join(dir, `${known.sessionId}.json`);
    if (!fs.existsSync(file)) continue;
    const base = { sessionId: known.sessionId, archived: known.archived };
    try {
      const raw = readJson(file);
      const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      read.push({
        ...base,
        name: text(row.nome) || known.name,
        updatedAt: text(row.aggiornata) || null,
        tasks: toTasks(row.compiti),
        waiting: keepVisible(known.sessionId, texts(row.attesa)),
        error: null,
      });
    } catch (error) {
      read.push({ ...base, name: known.name, updatedAt: null, tasks: [], waiting: [], error: String((error as Error).message || error).slice(0, 120) });
      // A file being written says nothing about what the person hid in it.
      if (hidden[known.sessionId]) stillHidden[known.sessionId] = hidden[known.sessionId];
    }
  }

  let project: Record<string, unknown> = {};
  let isProjectFileUnreadable = false;
  try {
    const raw = readJson(path.join(dir, PROJECT_FILE));
    if (raw && typeof raw === 'object') project = raw as Record<string, unknown>;
  } catch {
    // No project file, or one being written: the lists stay empty until the next read.
    isProjectFileUnreadable = fs.existsSync(path.join(dir, PROJECT_FILE));
  }
  const user = keepVisible(USER_WAITING_SOURCE, texts(project.utente));
  if (isProjectFileUnreadable && hidden[USER_WAITING_SOURCE]) stillHidden[USER_WAITING_SOURCE] = hidden[USER_WAITING_SOURCE];
  if (JSON.stringify(stillHidden) !== JSON.stringify(hidden)) {
    try {
      writeHidden(dir, stillHidden);
    } catch {
      // Tried again at the next read.
    }
  }
  const later: Record<string, string[]> = {};
  if (project.domani && typeof project.domani === 'object' && !Array.isArray(project.domani)) {
    for (const [name, items] of Object.entries(project.domani as Record<string, unknown>)) {
      const list = texts(items);
      if (list.length > 0) later[name] = list;
    }
  }
  return { projectPath, sessions: read, user, later, updatedAt: text(project.aggiornata) || null };
}
