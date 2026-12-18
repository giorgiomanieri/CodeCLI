import path from 'node:path';

import { sessionsDb } from '@/modules/database/index.js';

import { ensureCodaDir } from './coda.service.js';

type SessionLookup = (sessionId: string) => { custom_name?: string | null; project_path?: string | null } | null | undefined;

/** The queue rules for one session: its name, its own file and the project file, and what the panel's messages mean. Used by codaPromptFor. */
export function buildCodaPrompt(input: { sessionId: string; name: string; codaDir: string }): string {
  const own = path.join(input.codaDir, `${input.sessionId}.json`);
  const project = path.join(input.codaDir, 'progetto.json');
  return `# Work queue
CodeCLI shows the person a queue panel with what each session of this project is doing. You are the session "${input.name}"; your part is the file ${own}, and you write only that file, never another session's. Write it when you start or finish a piece of work, when your queue changes, and before each commit, as JSON: {"nome": "${input.name}", "aggiornata": "<dd/mm HH:MM from the clock>", "compiti": [{"id": "c1", "testo": "...", "stato": "inCorso"}], "attesa": ["..."]}. "stato" is "inCorso", "inCoda" or "inPausa"; each task keeps its short "id" for its whole life; "testo" is one short sentence in the person's language; "attesa" lists what waits for the person's action. Read the time from the clock, never guess it. If the person makes you the coordinator of the project, you also keep ${project}: {"aggiornata": "...", "utente": [...], "domani": {"<session name>": [...]}}. A message that starts with "[CodeCLI queue]" comes from the person's panel: "pause" means stop that task at the first safe point, without leaving the project broken, mark it "inPausa" and go on with the rest; "resume" means take it up again in its place in the order and mark it so. Confirm in one line.`;
}

/**
 * The queue rules of a CodeCLI session, with its project's queue folder made; null for no session or one without a project.
 * Called at each launch by the Claude runtime (chat) and by the terminal's prompt file.
 */
export function codaPromptFor(appSessionId: string | null | undefined, lookup: SessionLookup = (id) => sessionsDb.getSessionById(id)): string | null {
  if (!appSessionId) return null;
  const row = lookup(appSessionId);
  if (!row?.project_path) return null;
  const codaDir = ensureCodaDir(row.project_path);
  if (!codaDir) return null;
  const name = row.custom_name?.trim() || `Session ${appSessionId.slice(0, 8)}`;
  return buildCodaPrompt({ sessionId: appSessionId, name, codaDir });
}
