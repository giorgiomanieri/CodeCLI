# Pannello "Domande a parte" — piano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** pannello laterale con i fili `/btw` della sessione, ognuno continuabile; `/btw` in vista affiancata va al pannello.

**Architecture:** server: `threadId` sulle domande a parte e testo della copia con la storia del filo; client: raggruppa per `threadId` lo store esistente e lo mostra in un pannello accanto alla chat, togliendo le righe dalla trascrizione.

**Tech Stack:** come i piani precedenti.

**Spec:** `docs/superpowers/specs/2026-12-14-side-questions-panel-design.md`

## Global Constraints
- Messaggio client `chat.side_question` { sessionId, sideQuestionId, question, threadId?, options? }; `threadId` assente = filo nuovo con `threadId = sideQuestionId`.
- Eventi `side_question` portano `threadId`.
- Testo inviato alla copia per una domanda di un filo esistente: per ogni turno precedente "Domanda: …\nRisposta: …", poi la domanda nuova; stesso fork (`resume` + `forkSession`).
- Test client con `NODE_OPTIONS=--no-experimental-webstorage`. Commit Conventional Commits con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus
1. **Domanda successiva mentre la precedente del filo è ancora in corso**: il compositore del filo è disabilitato finché non finisce. Test nel Task 2.
2. **Filo continuato dopo riavvio del server** (storia non più in memoria): errore chiaro nel filo, nessuna domanda mandata senza contesto. Test nel Task 1.
3. **Cambio sessione**: il pannello mostra solo i fili della sessione aperta. Test nel Task 2.
4. **`/btw` vuoto**: come oggi (messaggio d'aiuto), nessun filo vuoto. Test nel Task 2.
5. **Mobile**: nessun pannello, righe nella trascrizione come oggi. Test nel Task 2.

---

### Task 1: Server — fili delle domande a parte
**Files:** Modify `server/modules/providers/services/side-questions.store.ts`, `server/modules/providers/services/side-questions.service.ts`, `server/modules/providers/list/claude/claude-side-question.provider.ts` (`buildForkPromptText`), `server/modules/websocket/services/chat-websocket.service.ts` (`handleChatSideQuestion`: legge `threadId`), `server/shared/types.ts`. Test nei file di test esistenti delle domande a parte (cerca `side-questions` in `server/**/tests`).
- [ ] Step 1: test — una domanda senza `threadId` crea il filo con `threadId = sideQuestionId` e l'evento lo porta; una domanda con `threadId` di un filo con 2 turni conclusi manda alla copia il testo con i 2 turni e poi la domanda; `threadId` sconosciuto → evento di errore `side_question` con stato `error` e messaggio "Il filo non è più disponibile" e nessuna query.
- [ ] Step 2: FAIL. Step 3: implementa. Step 4: PASS + tsc. Step 5: commit `feat(side-questions): continue a side question as a thread`.

### Task 2: Client — pannello
**Files:** Create `src/modules/chat/side-questions/SideQuestionsPanel.tsx`, `src/modules/chat/side-questions/useSideQuestionThreads.ts`. Modify `src/modules/chat/hooks/useSideQuestions.ts` / store (`threadId`), `src/modules/chat/hooks/useChatComposerState.ts` (`/btw` prima del ramo terminale; invio con `threadId`), `src/modules/chat/transcript/ChatMessagesPane.tsx` (niente righe `sideQuestion` quando il pannello è attivo), `src/modules/project-workspace/WorkspaceMain.tsx` e `WorkspaceHeader.tsx` (pulsante con contatore, pannello a destra della chat anche in vista affiancata), `src/shared/uiPreferences.ts` (`sideQuestionsPanelOpen`), locales. Modify `src/modules/chat/tests/composerTerminalMode.test.ts` (il test "/btw goes to the terminal" diventa "/btw goes to the side questions panel, never to the terminal"). Test `src/modules/chat/tests/sideQuestionsPanel.test.tsx`.
- [ ] Step 1: test — Review Focus 1, 3, 4, 5; una `/btw` apre il pannello e crea un filo; scrivere nel compositore del filo manda `chat.side_question` con `threadId`; ✕ chiude il filo (dismiss di ogni domanda); in vista affiancata `/btw` non scrive nel ponte del terminale.
- [ ] Step 2: FAIL. Step 3: implementa. Step 4: PASS + suite client + tsc + lint. Step 5: commit `feat(chat): side questions panel with continuable threads`.
