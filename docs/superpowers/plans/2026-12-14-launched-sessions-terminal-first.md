# Sessioni avviate annidate e sessioni nuove nel terminale — piano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sotto ogni sessione che ne avvia altre, una tendina con le sessioni avviate; ogni sessione nuova di Claude Code parte come `claude` nel terminale con un id assegnato prima.

**Architecture:** il sincronizzatore delle sessioni Claude legge da ogni trascrizione i titoli avviati con `start_session` e l'`agentName` delle sessioni avviate; un passo dopo l'indicizzazione assegna `launched_by_session_id`; la barra laterale raggruppa. Per l'avvio, il server crea la sessione dell'app con l'id di Claude scelto prima e la Shell lancia `claude --session-id`.

**Tech Stack:** come il piano precedente (Node/Express/SQLite, React, `npm test` per il server con `node:test`, `NODE_OPTIONS=--no-experimental-webstorage npx vitest run` per il client).

**Spec:** `docs/superpowers/specs/2026-12-14-launched-sessions-terminal-first-design.md`

## Global Constraints
- Solo provider Claude Code.
- Nome dello strumento: `mcp__ccd_session__start_session`; risultato riuscito riconosciuto dal testo `Started session "<titolo>"`.
- Sessione avviata = trascrizione il cui primo messaggio utente comincia con `Another Claude session sent a message:` e contiene `<cross-session-message from="local_`; titolo = primo `agentName` della trascrizione.
- Mai due processi `claude` sulla stessa sessione; nessuna sessione sparisce: senza padre resta al primo livello.
- Commit Conventional Commits con la riga `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. **Titolo avviato più volte nel tempo** (Regia riavvia "Clima" in giorni diversi): ogni figlia va al padre con l'avvio più recente non successivo alla sua creazione. Test nel Task 1.
2. **Padre archiviato o fuori pagina**: la figlia resta visibile al primo livello. Test nel Task 2.
3. **Fork e avviata insieme**: se una sessione ha `forkedFromSessionId`, vince il fork. Test nel Task 2.
4. **Doppio clic o doppio invio sulla sessione nuova**: una sola sessione dell'app e un solo terminale. Test nel Task 4.
5. **`claude --session-id` con trascrizione già esistente** (riapertura): si usa `--resume`, non `--session-id`. Test nel Task 3.

---

### Task 1: Server — legame "avviata da"
**Files:** Modify `server/modules/providers/list/claude/claude-session-synchronizer.provider.ts`, `server/modules/database/migrations.ts` (colonna `launched_by_session_id TEXT` + indice, come `forked_from_session_id` alle righe ~412-442 e ~571), `server/modules/database/repositories/sessions.db.ts` (colonna nelle SELECT e nell'upsert), `server/shared/types.ts`, il servizio che costruisce le righe della barra laterale e `session-upsert-broadcast.service.ts` (`launchedBySessionId`). Create `server/modules/providers/list/claude/claude-launched-sessions.ts`. Test `server/modules/providers/tests/claude-launched-sessions.test.ts`.
**Interfaces — Produces:** `extractLaunchFacts(lines: string[]): { startedTitles: Array<{ title: string; at: string }>; launchedTitle: string | null }`; `assignLaunchParents(rows: Array<{ sessionId: string; projectPath: string; createdAt: string; launchedTitle: string | null; startedTitles: Array<{title:string;at:string}> }>): Map<string, string>` (figlia → padre); campo `launchedBySessionId: string | null` sulle sessioni inviate al client (`SessionWithProvider`).
- [ ] Step 1: test di `extractLaunchFacts` su righe JSONL fatte a mano (tool_use + tool_result riuscito → un titolo con l'ora del result; result "No card was shown…" → nessun titolo; prima riga utente cross-session + `agentName` "Clima" → `launchedTitle` "Clima"; sessione normale → null). Test di `assignLaunchParents` (Review Focus 1; progetto diverso → nessun padre; nessun avvio prima della creazione → nessun padre).
- [ ] Step 2: esegui → FAIL. Step 3: implementa e collega (i fatti si salvano per sessione durante la sincronizzazione, l'assegnazione gira a fine scansione e a ogni file aggiornato). Step 4: test → PASS, `npx tsc --noEmit -p server/tsconfig.json`. Step 5: commit `feat(sessions): link sessions launched with start_session to their launcher`.

### Task 2: Client — tendina "sessioni avviate"
**Files:** Modify `src/shared/types.ts` (`launchedBySessionId?: string | null`), `src/modules/sidebar/utils/projectSessionTree.ts`, `src/modules/sidebar/SidebarProjectSessions.tsx`, locales `sidebar`/`common` (en, it: "{{count}} sessioni avviate", "avviata"). Test `src/modules/sidebar/tests/launchedSessionsTree.test.tsx`.
**Interfaces — Consumes:** `launchedBySessionId` dal Task 1.
- [ ] Step 1: test — figlie con `launchedBySessionId` del padre non sono al primo livello; sotto il padre c'è la riga "N sessioni avviate" chiusa; clic la apre e mostra le figlie rientrate con etichetta "avviata"; padre assente o archiviato → figlia al primo livello; fork vince sull'avvio; l'ordine delle figlie è per attività più recente.
- [ ] Step 2: FAIL. Step 3: implementa (gruppo come nodo figlio speciale, stato aperto in `sessionStorage` per id del padre). Step 4: PASS + suite sidebar + typecheck. Step 5: commit `feat(sidebar): collapsible group of launched sessions under their launcher`.

### Task 3: Server — sessione nuova con id assegnato e avvio con `--session-id`
**Files:** Modify `server/modules/providers/provider.routes.ts` (nuova `POST /api/providers/sessions/terminal` { projectPath } → { sessionId, providerSessionId }), `server/modules/database/repositories/sessions.db.ts` / servizio sessioni (creazione con `provider_session_id` dato), `server/modules/websocket/services/shell-websocket.service.ts` (`buildShellCommand`, righe ~270-288: con `resumeSessionId` e trascrizione inesistente → `claude --session-id "<uuid>"${launchFlags}`). Test nei file di test esistenti di shell-websocket e provider routes (cerca `resolveResumeSessionId` nei test).
**Interfaces — Produces:** rotta sopra; dipendenza `transcriptExists(providerSessionId: string, projectPath: string): boolean` iniettata nel builder.
- [ ] Step 1: test — POST crea una riga Claude con `provider_session_id` uuid v4 e restituisce i due id; due POST danno due sessioni diverse; comando con trascrizione assente = `claude --session-id "<uuid>"` (+ flag), con trascrizione presente = comando `--resume` di oggi (Review Focus 5).
- [ ] Step 2: FAIL. Step 3: implementa. Step 4: PASS + typecheck. Step 5: commit `feat(shell): start new Claude sessions in the terminal with a preassigned id`.

### Task 4: Client — sessione nuova sempre nel terminale
**Files:** Modify `src/shared/uiPreferences.ts` (`newSessionsInTerminal`, default true), impostazioni accanto all'interruttore degli avvisi del terminale, `src/modules/chat/hooks/useChatComposerState.ts` (invio senza sessione), `src/modules/project-workspace/WorkspaceMain.tsx` e il punto che gestisce "Nuova sessione" (`onNewSession`/`newSessionTrigger`), `src/shared/api.ts`. Test `src/modules/chat/tests/composerNewSessionInTerminal.test.ts`.
**Interfaces — Consumes:** rotta del Task 3; ponte d'ingresso e split esistenti.
- [ ] Step 1: test — con la preferenza attiva e provider Claude, il primo invio senza sessione chiama la rotta una volta, naviga alla sessione restituita, attiva lo split e, quando il ponte è pronto, manda il testo al terminale; non manda `chat.send`; un secondo invio durante l'attesa non crea un'altra sessione (Review Focus 4); preferenza spenta o provider diverso → percorso di prima.
- [ ] Step 2: FAIL. Step 3: implementa. Step 4: PASS + suite client + typecheck + lint. Step 5: commit `feat(chat): new Claude sessions start in the terminal`.

### Task 5: Build e prova
- [ ] `npm run build` → exit 0. Prova a mano dopo il riavvio dell'app (insieme al Task 7 del piano precedente): sessione nuova dalla chat → terminale con `claude --session-id`, un solo processo; in D:\Pianeta, Regia mostra la tendina con le sue sessioni.
