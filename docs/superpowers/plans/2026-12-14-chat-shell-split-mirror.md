# Chat affiancata alla Shell: piano di implementazione

> **Per chi esegue:** SOTTO-SKILL OBBLIGATORIA: usare superpowers:subagent-driven-development o superpowers:executing-plans per eseguire il piano task per task. I passi usano caselle `- [ ]`.

**Goal:** mostrare Chat e Shell affiancate sulla stessa sessione, con la chat che si aggiorna da sola come specchio e il cui compositore scrive nel terminale.

**Architecture:** nessuna modifica al server. Il server osserva già i file di sessione e trasmette `session_upserted`; la Shell accetta già `{type:'input', data}` e lo scrive nel PTY. Il client ottiene tre pezzi nuovi: un ponte (`ShellInputBridge`) con cui la Shell espone il suo invio al compositore, un ramo "modalità terminale" nel compositore, e un aggiornamento della chat a ogni `session_upserted` della sessione aperta. Il layout affiancato sta in `WorkspaceMain`.

**Tech Stack:** React, TypeScript, vitest + @testing-library/react (`npm run test:client`), xterm.js, `npm run typecheck`, `npm run lint:client`.

**Spec:** `docs/superpowers/specs/2026-12-14-chat-shell-split-mirror-design.md`

## Global Constraints

- Nessuna lettura o interpretazione dell'output ANSI del terminale.
- In modalità affiancata il compositore non avvia mai `chat.send` né alloca sessioni: scrive solo nel terminale.
- Solo Claude Code nella prima versione (`provider === 'claude'`).
- Testo su più righe inviato come bracketed paste (`\x1b[200~` … `\x1b[201~`), poi `\r`.
- Immagini come percorso assoluto, altri file come `@percorso assoluto`.
- Layout affiancato non disponibile su mobile (`isMobile`).
- Stringhe nuove dell'interfaccia: aggiungerle come le chiavi recenti del progetto (`git log -- src/modules/i18n`), almeno inglese e italiano.
- Regole del repository per il frontend (`AGENTS.md` e `.agents/skills/frontend-module-standards/SKILL.md`, da leggere prima di toccare `src/`): import interni solo con `@/...`; tra moduli solo tramite `index.ts`; solo `type`, mai `interface`; i tipi usati da più file stanno in `src/shared/types.ts` con commento e separatori di gruppo; ogni nuovo stato ha un commento sopra che ne spiega il motivo; test nel `tests/` del modulo proprietario.
- Prima di concludere: `npm run test:client`, `npm run build:client`, `npm run typecheck`, `npm run lint`.
- Partire da `main`. Il branch `feat/chat-quote-reply` non va toccato; la citazione scrive nel compositore e funziona già in questa modalità.

## Review Focus

- Testo incollato che contiene `\x1b`, in particolare `\x1b[201~`: non deve chiudere l'incolla né iniettare tasti.
- Testo con `\n` finale o righe vuote: un solo invio, nessun a capo perso.
- Allegato con percorso relativo al progetto o con spazi: percorso assoluto, spazi con backslash.
- Terminale non connesso: testo e allegati restano nel compositore, nessun `chat.send`, nessuna sessione creata.
- Raffica di `session_upserted` o eventi di altre sessioni: poche richieste di messaggi, solo per la sessione aperta.

---

### Task 1: Prova manuale del caricamento di immagini dal percorso

**Files:**
- Modify: `docs/superpowers/specs/2026-12-14-chat-shell-split-mirror-design.md` (aggiungere sezione "Esito della prova")

Nessun codice: è la verifica prevista dal design.

- [ ] **Step 1:** In un terminale reale, in una cartella di prova, avviare `claude`. Digitare il percorso assoluto di un PNG seguito da una domanda ("cosa vedi?"). Atteso: la TUI mostra l'immagine come allegato (`[Image #1]` o equivalente) e la risposta la descrive.
- [ ] **Step 2:** Ripetere con un percorso contenente uno spazio, con e senza backslash prima dello spazio. Annotare quale forma funziona.
- [ ] **Step 3:** Ripetere con `@percorso` per un file di testo. Atteso: il file viene letto.
- [ ] **Step 4:** Scrivere l'esito nella spec. Se l'immagine non carica da percorso, fermarsi e riportarlo: le immagini restano fuori dalla prima versione e i Task 2 e 4 perdono la parte immagini.
- [ ] **Step 5:** Commit: `git add docs/superpowers/specs/2026-12-14-chat-shell-split-mirror-design.md && git commit -m "docs: esito prova allegati nel terminale"`

### Task 2: Costruzione del testo da inviare al terminale

**Files:**
- Create: `src/modules/chat/utils/terminalInput.ts`
- Test: `src/modules/chat/tests/terminalInput.test.ts`

**Interfaces:**
- Produces: `buildTerminalInput(params: { text: string; attachments: ChatAttachment[]; projectPath: string }): string` (tipo `ChatAttachment` da `@/shared/types`).

- [ ] **Step 1: Test che falliscono**, in `terminalInput.test.ts`, con questi nomi e asserzioni:
  - `single line text ends with carriage return`: `buildTerminalInput({text:'ciao', attachments:[], projectPath:'/p'})` è `'ciao\r'`.
  - `multi-line text is wrapped in bracketed paste`: `'a\nb'` diventa `'\x1b[200~a\nb\x1b[201~\r'`.
  - `escape characters are stripped from text`: `'x\x1b[201~y'` produce un risultato che contiene `\x1b[200~`/`\x1b[201~` al massimo come delimitatori propri (un solo `\x1b[201~` e solo quando il testo è su più righe) e nessun altro `\x1b`.
  - `trailing newlines do not add extra submits`: `'ciao\n\n'` termina con un solo `\r`.
  - `image attachment is appended as absolute path`: allegato `{path:'/home/u/.cloudcli/assets/a.png', mimeType:'image/png'}` aggiunge ` /home/u/.cloudcli/assets/a.png` prima di `\r`.
  - `file attachment is appended as @path`: allegato non immagine aggiunge ` @/abs/f.txt`.
  - `relative path is resolved against project path`: `{path:'assets/a.png'}` con `projectPath:'/p'` produce `/p/assets/a.png`.
  - `spaces in paths are backslash-escaped` (o la forma trovata nel Task 1).
- [ ] **Step 2:** Eseguire `npx vitest run src/modules/chat/tests/terminalInput.test.ts`. Atteso: FAIL, modulo mancante.
- [ ] **Step 3:** Implementare `buildTerminalInput` in `src/modules/chat/utils/terminalInput.ts`. Usare `isImageAttachment` già importato da `useChatComposerState.ts` per distinguere le immagini; rimuovere ogni carattere di controllo tranne `\n` e `\t`; togliere gli `\n` finali prima di decidere il bracketed paste.
- [ ] **Step 4:** Rieseguire il test. Atteso: PASS.
- [ ] **Step 5:** Commit: `git add src/modules/chat/utils/terminalInput.ts src/modules/chat/tests/terminalInput.test.ts && git commit -m "chat: build terminal input from composer text and attachments"`

### Task 3: Ponte di invio verso la Shell

**Files:**
- Modify: `src/shared/types.ts` (tipo `ShellInputBridge`, usato da shell, standalone-shell, chat e project-workspace; commento e gruppo come da regole)
- Create: `src/modules/project-workspace/hooks/useShellInputBridge.ts` (unico consumatore: `WorkspaceMain`; la fabbrica `createShellInputBridge` sta in questo file ed è esportata solo per il test)
- Modify: `src/modules/shell/Shell.tsx`, `src/modules/standalone-shell/StandaloneShell.tsx` (nuova prop opzionale `inputBridge?: ShellInputBridge`, passata fino a `Shell`)
- Test: `src/modules/project-workspace/tests/shellInputBridge.test.ts`

**Interfaces:**
- Produces:
  - `type ShellInputBridge = { attach(sender: (data: string) => void): () => void; send(data: string): boolean; isReady(): boolean; subscribe(listener: () => void): () => void }` in `@/shared/types`
  - `createShellInputBridge(): ShellInputBridge` e `useShellInputBridge(): ShellInputBridge` (la seconda crea il ponte una volta con `useMemo`)

- [ ] **Step 1: Test che falliscono**: `send returns false when nothing is attached`; `send forwards data to the attached sender and returns true`; `detach makes the bridge not ready again`; `subscribe listeners are notified on attach and detach`; `a second attach replaces the first sender`.
- [ ] **Step 2:** `npx vitest run src/modules/project-workspace/tests/shellInputBridge.test.ts`. Atteso: FAIL.
- [ ] **Step 3:** Implementare `createShellInputBridge` (stato interno = sender corrente o null, con commento sul perché esiste; `isReady` restituisce se c'è un sender).
- [ ] **Step 4:** In `Shell.tsx`, quando la connessione è aperta (`isConnected` da `useShellRuntime`), chiamare `inputBridge.attach` con un sender che usa `sendSocketMessage` (già in `@/modules/shell/utils/socket`) per spedire `{ type: 'input', data }` sul socket del runtime; il cleanup dell'effetto esegue il detach restituito. Il sender deve leggere il socket corrente al momento dell'invio, non catturarlo.
- [ ] **Step 5:** Test e `npm run typecheck`. Atteso: PASS, nessun errore.
- [ ] **Step 6:** Commit: `git add src && git commit -m "shell: expose an input bridge for the chat composer"`

### Task 4: Modalità terminale nel compositore

**Files:**
- Modify: `src/shared/types.ts` (tipo `ChatTerminalInput = { bridge: ShellInputBridge; enabled: boolean }`, usato da chat e project-workspace)
- Modify: `src/modules/chat/hooks/useChatComposerState.ts` (nuovo argomento `terminalInput?: ChatTerminalInput | null`)
- Modify: `src/modules/chat/ChatInterface.tsx` (nuova prop `terminalInput`, passata al hook)
- Test: `src/modules/chat/tests/composerTerminalMode.test.tsx` (stile di `composerRouteSessionGuard.test.tsx`)

**Interfaces:**
- Consumes: `buildTerminalInput` (Task 2), `ShellInputBridge` (Task 3).

- [ ] **Step 1: Test che falliscono**:
  - `submit sends text to the terminal bridge and not through chat.send`: con `enabled: true` e bridge pronto, `sendMessage` non viene chiamato e `bridge.send` riceve `'ciao\r'`; l'input si svuota.
  - `submit with attachments uploads them and sends their paths to the terminal`.
  - `submit with terminal not ready keeps the text and sends nothing`: `bridge.send` non invocato, nessun `createSession`, il testo resta nel compositore, compare un messaggio di errore.
  - `slash commands go to the terminal untouched`: `'/plan'` arriva come `'/plan\r'`.
  - `terminal mode off keeps the existing chat.send path`.
- [ ] **Step 2:** `npx vitest run src/modules/chat/tests/composerTerminalMode.test.tsx`. Atteso: FAIL.
- [ ] **Step 3:** In `submitMessage`, subito dopo il controllo `/btw` e prima del ramo `isLoading`, aggiungere un ramo che si attiva con `terminalInput?.enabled`: se `!bridge.isReady()` aggiunge l'errore e termina senza toccare l'input; altrimenti carica gli allegati con `uploadAttachmentFiles(currentAttachments, createSteerMessageId())`, invia `buildTerminalInput({ text: currentInput, attachments: uploaded as ChatAttachment[], projectPath: selectedProject.fullPath || selectedProject.path || '' })`, e riusa la stessa pulizia del ramo dei comandi slash (`recordSentMessage`, `setInput('')`, `inputValueRef.current = ''`, `setAttachedFiles([])`, `setAttachmentRejections([])`, `resetCommandMenuState()`, altezza della textarea).
- [ ] **Step 4:** Test del file e `npx vitest run src/modules/chat` per verificare che i test esistenti non si rompano. Atteso: PASS.
- [ ] **Step 5:** Commit: `git add src/modules/chat && git commit -m "chat: send composer input to the terminal in split mode"`

### Task 5: Aggiornamento della chat a ogni modifica della sessione

> **Annullato in esecuzione:** il percorso esiste già (`useProjectsState` incrementa `externalMessageUpdate` quando la trascrizione della sessione aperta cambia su disco e la chat ricarica gli ultimi messaggi). Basta che in split la chat resti attiva. Il commit del Task 5 è stato annullato con `git revert`.

**Files:**
- Modify: `src/modules/chat/hooks/useChatRealtimeHandlers.ts` (nuovo argomento `mirrorActive: boolean`; il ramo `case 'session_upserted'` oggi esce senza fare nulla)
- Modify: `src/modules/chat/ChatInterface.tsx` (prop `mirrorActive`, passata al hook)
- Test: `src/modules/chat/tests/chatMirrorRefresh.test.tsx`

**Interfaces:**
- Consumes: `requestLatestMessages(sessionId: string, allowNetwork?: boolean)` già passato a `useChatRealtimeHandlers`.

- [ ] **Step 1: Test che falliscono**:
  - `session_upserted for the viewed session requests the latest messages when mirroring`.
  - `session_upserted matching providerSessionId of the viewed session also refreshes`.
  - `session_upserted for another session does nothing`.
  - `session_upserted does nothing when mirrorActive is false`.
  - `a burst of ten events results in at most two network refreshes` (si appoggia alla coalescenza di `createMessageHistoryRefreshCoordinator`).
- [ ] **Step 2:** `npx vitest run src/modules/chat/tests/chatMirrorRefresh.test.tsx`. Atteso: FAIL.
- [ ] **Step 3:** Nel ramo `session_upserted`: se `mirrorActive` e `msg.sessionId` o `msg.providerSessionId` coincide con la sessione visualizzata (`activeViewSessionIdRef.current`), chiamare `void requestLatestMessages(sid, true)`; in ogni caso poi `return` come oggi.
- [ ] **Step 4:** Test e `npm run typecheck`. Atteso: PASS.
- [ ] **Step 5:** Commit: `git add src/modules/chat && git commit -m "chat: refresh the viewed session on transcript changes when mirroring"`

### Task 6: Layout affiancato e interruttore

**Files:**
- Modify: `src/shared/uiPreferences.ts` (nuova chiave booleana `chatShellSplit`, default `false`, seguendo `DEFAULTS` e il tipo `UiPreferences`)
- Modify: `src/modules/project-workspace/WorkspaceMain.tsx`, `src/modules/project-workspace/WorkspaceHeader.tsx`
- Test: `src/modules/project-workspace/tests/workspaceSplitView.test.tsx`

**Interfaces:**
- Consumes: `useShellInputBridge` (Task 3), props `terminalInput` e `mirrorActive` di `ChatInterface` (Task 4 e 5).

- [ ] **Step 1: Test che falliscono**:
  - `split view renders chat and shell together when enabled on chat or shell tab`.
  - `split view is ignored on mobile and on other tabs`.
  - `split view passes terminalInput enabled and mirrorActive to the chat`.
  - `split view is off for providers other than claude` (il compositore resta nel percorso normale).
- [ ] **Step 2:** `npx vitest run src/modules/project-workspace/tests/workspaceSplitView.test.tsx`. Atteso: FAIL.
- [ ] **Step 3:** In `WorkspaceMain`: ottenere il ponte da `useShellInputBridge()` (stato nuovo con commento sul perché); calcolare `isSplit = chatShellSplit && !isMobile && provider === 'claude' && (activeTab === 'chat' || activeTab === 'shell')`; con `isSplit` mostrare chat e shell in due colonne con divisore ridimensionabile (riusare lo schema di `resizeHandleRef` dell'editor), `ChatInterface isActive` vero, `StandaloneShell isActive` vero e `inputBridge`, `terminalInput={{ bridge, enabled: userToggle }}`, `mirrorActive`. Senza `isSplit` il comportamento resta identico a oggi.
- [ ] **Step 4:** In `WorkspaceHeader` aggiungere il pulsante "Affianca" (nascosto su mobile) che commuta `chatShellSplit`, e nel compositore l'interruttore "Invia al terminale" (attivo per default in split) che alimenta `enabled`. Stringhe via i18n.
- [ ] **Step 5:** `npm run test:client`, `npm run typecheck`, `npm run lint:client`. Atteso: tutto verde.
- [ ] **Step 6:** Commit: `git add src && git commit -m "workspace: add chat and shell split view"`

### Task 7: Aggancio della chat a una sessione nuova creata dal terminale

> **Scartato in esecuzione:** il server identifica il terminale con `progetto_idSessione`. Cambiare la sessione selezionata fa ripartire la Shell con `claude --resume <id>` mentre il processo avviato senza sessione resta vivo: due CLI sulla stessa sessione, contro l'anti-obiettivo della spec.

Separato per poterlo togliere senza toccare il resto.

**Files:**
- Modify: `src/modules/project-workspace/hooks/useProjectsState.ts` (già consuma `session_upserted`)
- Test: `src/modules/project-workspace/tests/projectsStateSplitAttach.test.ts`

- [ ] **Step 1: Test che falliscono**: `attaches to a new session of the same project when split is on and no session is selected`; `ignores sessions of other projects`; `does nothing when a session is already selected`; `does nothing when split is off`.
- [ ] **Step 2:** `npx vitest run src/modules/project-workspace/tests/projectsStateSplitAttach.test.ts`. Atteso: FAIL.
- [ ] **Step 3:** Nel gestore di `session_upserted`, con split attivo, nessuna sessione selezionata e `event.project?.path` uguale al progetto aperto, selezionare la sessione dell'evento con la stessa funzione usata per la navigazione alle sessioni (`onNavigateToSession`).
- [ ] **Step 4:** Test e `npm run typecheck`. Atteso: PASS.
- [ ] **Step 5:** Commit: `git add src && git commit -m "workspace: attach split chat to a session created by the terminal"`
