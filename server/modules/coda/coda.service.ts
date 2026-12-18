import fs from 'node:fs';
import path from 'node:path';

import type { CodaSession, CodaSnapshot, CodaTask, CodaTaskState } from '@/shared/types.js';

const MAX_TEXT = 300;
const MAX_TASKS = 50;
const STATES = new Set<CodaTaskState>(['inCorso', 'inCoda', 'inPausa']);
const PROJECT_FILE = 'progetto.json';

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
        waiting: texts(row.attesa),
        error: null,
      });
    } catch (error) {
      read.push({ ...base, name: known.name, updatedAt: null, tasks: [], waiting: [], error: String((error as Error).message || error).slice(0, 120) });
    }
  }

  let project: Record<string, unknown> = {};
  try {
    const raw = readJson(path.join(dir, PROJECT_FILE));
    if (raw && typeof raw === 'object') project = raw as Record<string, unknown>;
  } catch {
    // No project file, or one being written: the lists stay empty until the next read.
  }
  const later: Record<string, string[]> = {};
  if (project.domani && typeof project.domani === 'object' && !Array.isArray(project.domani)) {
    for (const [name, items] of Object.entries(project.domani as Record<string, unknown>)) {
      const list = texts(items);
      if (list.length > 0) later[name] = list;
    }
  }
  return { projectPath, sessions: read, user: texts(project.utente), later, updatedAt: text(project.aggiornata) || null };
}
