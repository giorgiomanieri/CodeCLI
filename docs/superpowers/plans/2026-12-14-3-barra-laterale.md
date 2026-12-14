# Barra laterale ad albero con subagenti Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** La barra laterale mostra progetti → sessioni → subagenti a tendina, con icona di stato animata, e un subagente si apre in sola lettura.

**Architecture:** Il server espone l'elenco dei subagenti di una sessione e la trascrizione di uno, riusando le funzioni di lettura di `claude-sessions.provider.ts`, e segnala i cambi nei file `subagents/` con un watcher dedicato. Il client aggiunge un terzo livello sotto la riga di sessione (non dentro `buildProjectSessionTree`) e una vista chat in sola lettura.

**Tech Stack:** TypeScript server (node:test), React + vitest.

**Spec:** `docs/superpowers/specs/2026-12-14-semplificazione-app-chat-terminale-design.md` (leggerlo prima di iniziare). Fa parte di una serie di 4 piani, da eseguire in ordine: 1 app desktop, 2 chat unica, 3 barra laterale, 4 aspetto.

## Global Constraints

- Solo locale: nessun riferimento a cloudcli.ai, account cloud, ambienti remoti, SSH/IDE, schede, deep link `cloudcli://`.
- Il server ascolta sempre su `0.0.0.0` (LAN), login esistente (`auth.db`) per gli accessi.
- Ogni messaggio della chat passa dal `claude` interattivo in PTY (Code Mode). Nessuna chat via SDK per l'uso normale.
- Nessuna funzione esistente del fork va persa: chat in modalità terminale, hook strumento in corso, card permessi, /btw e thread, deleghe, anteprima immagini, server MCP, plugin, browser-use, notifiche.
- Windows 11 è la piattaforma principale; l'interfaccia deve funzionare anche da browser di telefono.
- Testi dell'interfaccia in italiano tramite i18n esistente (`src/modules/i18n`), chiavi anche in inglese.
- Comandi: server `npm test` (node:test via tsx), client `npm run test:client` (vitest), `npm run typecheck`, `npm run lint`. Ogni task termina con tutti e quattro verdi.
- Commit piccoli, messaggi in stile del repo (`feat(area): ...`), chiusi con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Dipende da:** piano 2, Task 5 (`useAllSessionActivity`, `AgentActivityIcon`).

## Review Focus

- Sessione con decine di subagenti: la tendina li mostra ordinati per ultima attività, i più recenti per primi, senza bloccare la barra (caricamento solo all'apertura) → test in Task 3.
- `agentId` costruito per uscire dalla cartella (`../`): il server risponde 404 e non legge file fuori da `<sessione>/subagents/` → test in Task 1.
- File di subagente ancora in scrittura (ultima riga JSON incompleta): elenco e trascrizione si caricano ignorando la riga rotta → test in Task 1.
- Sessione aperta da telefono e PC: un nuovo subagente compare in entrambe le barre senza ricaricare → test in Task 2.
- Funzioni esistenti (rinomina, pin, ricerca, "+ Nuova") continuano a funzionare con il terzo livello → test in Task 3.

---

### Task 1: API subagenti

**Files:**
- Create: `server/modules/providers/list/claude/claude-subagents.service.ts`
- Modify: `server/modules/providers/provider.routes.ts` (due rotte)
- Test: `server/modules/providers/tests/claude-subagents.test.ts`

**Interfaces:**
- Consumes: `readClaudeSubagentTranscript(filePath)`, `readClaudeSubagentMeta`, `findClaudeSubagentTranscript(projectDir, providerSessionId, agentId)` da `claude-sessions.provider.ts` (esportarle se non lo sono).
- Produces:
  - `listClaudeSubagents(projectDir: string, providerSessionId: string): Promise<SubagentSummary[]>` con `SubagentSummary = { agentId: string; description: string | null; subagentType: string | null; startedAt: string | null; lastActivityAt: string; messageCount: number }`, ordinati per `lastActivityAt` decrescente. `description`/`subagentType` dalla meta o dalla riga di lancio nella sessione madre.
  - `GET /api/sessions/:sessionId/subagents` → `{ subagents: SubagentSummary[] }`.
  - `GET /api/sessions/:sessionId/subagents/:agentId/messages` → stesso formato normalizzato di `fetchHistory` (`{ messages, ... }`), 404 se `agentId` non corrisponde a `^[A-Za-z0-9_-]+$` o il file non esiste.

- [ ] **Step 1: Write the failing tests** (cartella temporanea con JSONL finti): `listsSubagentsNewestFirst`; `returnsEmptyWhenNoSubagentsDir`; `skipsTruncatedLastLine`; `rejectsPathTraversalAgentId` (404); `transcriptIsNormalized`.
- [ ] **Step 2:** `npm test` → FAIL. **Step 3:** implementare. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(sessions): elenco e trascrizione dei subagenti`

### Task 2: Aggiornamenti in tempo reale dei subagenti

**Files:**
- Create: `server/modules/providers/services/subagents-watcher.service.ts`
- Modify: `server/index.ts` (avvio/chiusura insieme a `initializeSessionsWatcher`)
- Test: `server/modules/providers/tests/subagents-watcher.test.ts`

**Interfaces:**
- Produces: `initializeSubagentsWatcher(rootPath = ~/.claude/projects)`, `closeSubagentsWatcher()`; osserva solo `*/*/subagents/agent-*.jsonl` (il watcher delle sessioni continua a ignorarli); messaggio WebSocket a tutti i client `subagents_updated` `{ providerSessionId, agentId, lastActivityAt }`, al massimo uno ogni 1 s per `agentId`.

- [ ] **Step 1: Write the failing tests:** `emitsOnNewSubagentFile`; `throttlesRepeatedWrites`; `ignoresNonAgentFiles`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementare. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(sessions): avvisa i client quando un subagente cambia`

### Task 3: Terzo livello nella barra laterale

**Files:**
- Create: `src/modules/sidebar/SidebarSubagentList.tsx`, `src/modules/sidebar/hooks/useSessionSubagents.ts`
- Modify: `src/modules/sidebar/SidebarSessionItem.tsx` (freccia di apertura + icona di stato), `src/modules/sidebar/SidebarProjectSessions.tsx`, `src/utils/api` (o il client API esistente: `api.sessionSubagents(sessionId)`, `api.subagentMessages(sessionId, agentId)`)
- Test: `src/modules/sidebar/tests/sidebarSubagents.test.tsx`

**Interfaces:**
- Consumes: Task 1/2; piano 2 `useAllSessionActivity`, `AgentActivityIcon`.
- Produces: `useSessionSubagents(sessionId: string, enabled: boolean): { subagents: SubagentSummary[]; loading: boolean }` (carica alla prima apertura, si aggiorna con `subagents_updated`). Stato aperto/chiuso per sessione in memoria (non persistito). Un subagente è "attivo" se `lastActivityAt` è negli ultimi 15 s e la sessione madre non è `idle`: in quel caso `AgentActivityIcon activity="tool"`.
- La freccia compare solo se la sessione ha almeno un subagente (la conta arriva con l'elenco; prima dell'apertura si mostra se la riga di sessione ha `launchedCount > 0` o un lancio Agent nella cronologia — se il dato non c'è, la freccia è sempre visibile e la lista vuota dice "Nessun subagente").

- [ ] **Step 1: Write the failing tests:** `expandsAndLoadsSubagentsOnce`; `newestFirst`; `liveUpdateAddsSubagent`; `activeSubagentShowsIcon`; `sessionActivityIconOnRow`; regressione: `renamePinSearchNewSessionStillWork` (rinomina con doppio clic, pin, filtro, "+ Nuova" su una sessione con subagenti).
- [ ] **Step 2:** `npm run test:client` → FAIL. **Step 3:** implementare. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(sidebar): subagenti a tendina sotto ogni sessione`

### Task 4: Vista in sola lettura di un subagente

**Files:**
- Modify: router del client (dove sono definite le rotte `/session/:id`), `src/modules/chat/ChatInterface.tsx` (prop `readOnly`), `src/modules/chat/hooks/useChatMessages.ts` (sorgente alternativa)
- Test: `src/modules/chat/tests/subagentReadOnlyView.test.tsx`

**Interfaces:**
- Produces: rotta `/session/:sessionId/agent/:agentId`; `ChatInterface` con `readOnly` nasconde il composer e mostra in cima "Subagente · <descrizione>" con link "Torna alla sessione"; i messaggi vengono da `api.subagentMessages` e si ricaricano su `subagents_updated` per quell'`agentId`.

- [ ] **Step 1: Write the failing tests:** `rendersTranscriptWithoutComposer`; `backLinkGoesToParentSession`; `reloadsOnUpdate`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementare. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(chat): apre un subagente in sola lettura`
