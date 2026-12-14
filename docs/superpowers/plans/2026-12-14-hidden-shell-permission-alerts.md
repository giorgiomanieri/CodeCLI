# Terminale nascosto, avvisi e permessi dalla chat, uso nel desktop — piano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** nella vista affiancata Chat + Shell il terminale si può nascondere; la chat mostra quando Claude Code nel terminale aspetta l'utente e permette di consentire o negare i permessi; l'app desktop installata usa questo server.

**Architecture:** due hook di Claude Code (`Notification`, `PermissionRequest`) eseguono uno script Node del server che parla con un endpoint locale protetto da token. Il server gira gli eventi ai client che guardano quella sessione in vista affiancata, riusando il flusso `permission_request` / `chat.permission-response` / `permission_resolved` che la chat ha già per le esecuzioni SDK. Il nascondi tiene montata la Shell e sospende fit e resize.

**Tech Stack:** Node + Express + ws (server, test con `node:test` via `npm test`), React + xterm.js (client, test con `vitest` via `npm run test:client`), TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-14-hidden-shell-permission-alerts-design.md` (e il design di partenza `2026-12-14-chat-shell-split-mirror-design.md`).

Ramo: `feat/chat-shell-split`, cartella `D:\Claude\claudecodeui`.

## Global Constraints

- Solo provider Claude Code, solo desktop (non mobile), come la vista affiancata esistente (`canSplitView`).
- Nessuna decisione senza clic: server spento, token errato, nessun client che guarda, errore, timeout o "Rispondi nel terminale" → lo script esce con codice 0 **senza output**.
- Lo script dell'hook non blocca mai Claude Code per gli avvisi: `Notification` ha un timeout di rete di 2 s ed esce sempre 0.
- Timeout dell'hook `PermissionRequest`: 600 s nella voce di `settings.json`; lo script smette di aspettare a 590 s.
- Formato della decisione: `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}` oppure `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"deny","message":"Negato dall'utente dalla chat"}}}`. Niente `updatedPermissions`.
- Endpoint: `/api/claude-hooks/*`, solo da indirizzo loopback e con header `x-cloudcli-hook-token` uguale al token (confronto a tempo costante come `secretsMatch` di browser-use).
- File con porta e token: `~/.cloudcli/claude-hooks.json` = `{"port": <numero>, "token": "<hex 64>"}`, scritto all'avvio del server; token in `appConfigDb` sotto `claude_hooks_token` (stesso schema di `getOrCreateMcpToken`).
- Le voci dell'hook in `~/.claude/settings.json` si riconoscono dal marcatore `cloudcli-claude-hook` nel comando; scrittura atomica (file temporaneo + rename) con copia `settings.json.cloudcli-bak` prima della prima modifica; le altre chiavi restano identiche.
- Testi dell'interfaccia in `en` e `it` (`src/modules/i18n/locales/{en,it}/`).

## Review Focus

1. **Due finestre di CloudCLI sulla stessa sessione**: vince il primo clic, l'altra vede sparire il riquadro (`permission_resolved`). Test nel Task 2.
2. **Id della sessione**: l'hook manda l'id di Claude (`provider_session_id`), la chat ragiona con l'id della sessione dell'app. Il server traduce con `sessionsDb.getSessionByProviderSessionId`; un id sconosciuto vale "nessun client". Test nel Task 2.
3. **L'utente preme Esc nel terminale o Claude Code uccide l'hook**: la connessione HTTP si chiude, il server ritira la richiesta e manda `permission_cancelled`. Test nel Task 2.
4. **Terminale nascosto durante una ridimensione della finestra**: nessun messaggio `resize` con 0 colonne verso il PTY; al ritorno un solo fit. Test nel Task 5.
5. **`settings.json` con commenti o non valido**: l'installazione si rifiuta con un errore chiaro e non scrive niente. Test nel Task 4.

---

### Task 1: Prova a mano del comportamento dell'hook

Serve a confermare l'unico punto che la documentazione non dice: con exit 0 senza output su `PermissionRequest` compare la richiesta normale.

**Files:**
- Create (temporaneo, poi eliminato): `%TEMP%\hookprova\.claude\settings.local.json`, `%TEMP%\hookprova\log.js`

- [ ] **Step 1:** `log.js` legge stdin e lo aggiunge a `log.txt`, esce 0 senza output. `settings.local.json` registra `log.js` per `PermissionRequest` e `Notification` (matcher `*`).
- [ ] **Step 2:** in `%TEMP%\hookprova` avvia `claude` in modalità normale (non auto) e chiedi "esegui `echo ciao`".
  Expected: compare la normale richiesta di permesso; `log.txt` contiene un JSON con `hook_event_name: "PermissionRequest"`, `tool_name: "Bash"`, `tool_input.command`, `session_id`; dopo ~6 s un `Notification` con `notification_type: "permission_prompt"`.
- [ ] **Step 3:** annota in fondo allo spec, sezione 2b, i nomi dei campi visti. Se la richiesta normale NON compare, fermati e riferisci: il resto del piano va rivisto.
- [ ] **Step 4:** elimina `%TEMP%\hookprova`.

### Task 2: Server — registro delle richieste e endpoint `/api/claude-hooks`

**Files:**
- Create: `server/modules/claude-hooks/claude-hooks.registry.ts`, `server/modules/claude-hooks/claude-hooks.routes.ts`, `server/modules/claude-hooks/claude-hooks.token.ts`, `server/modules/claude-hooks/index.ts`
- Modify: `server/index.ts` (montaggio come `/api/browser-use-mcp`, con `parsePublicBody`, prima dell'autenticazione), `server/modules/websocket/services/chat-websocket.service.ts` (case `chat.permission-response` e nuovo `terminal-hooks.watch`), `server/shared/types.ts` (`GatewayEventKind` += `'terminal_attention'`)
- Test: `server/modules/claude-hooks/tests/claude-hooks.registry.test.ts`, `server/modules/claude-hooks/tests/claude-hooks.routes.test.ts`

**Interfaces:**
- Produces:
  - `getOrCreateClaudeHooksToken(): string`; `writeClaudeHooksDescriptor(port: number): Promise<void>` (scrive `~/.cloudcli/claude-hooks.json`, chiamata all'avvio dopo `listen`).
  - Registro: `watchSession(clientId: string, sessionId: string | null): void` (un client guarda al più una sessione), `hasWatcher(sessionId: string): boolean`, `openPermission(req: { sessionId: string; toolName: string; input: unknown }): { requestId: string; decision: Promise<HookDecision | null> } `, `resolvePermission(requestId: string, d: HookDecision | null): boolean` (false se già risolta), `cancelPermission(requestId: string): void`, `isHookRequest(requestId: string): boolean` (id con prefisso `hook_`).
  - `type HookDecision = { behavior: 'allow' } | { behavior: 'deny'; message: string }`.
  - `POST /api/claude-hooks/notification` body = JSON dell'hook → 204; se c'è un watcher manda a quei client `{ kind: 'terminal_attention', sessionId, notificationType, message, timestamp }`.
  - `POST /api/claude-hooks/permission-request` body = JSON dell'hook → senza watcher 200 `{ decision: null }` subito; altrimenti manda ai watcher `{ kind: 'permission_request', sessionId, requestId, toolName, input, context: { source: 'terminal-hook' } }`, aspetta la decisione e risponde 200 `{ decision: HookDecision | null }`. Su chiusura della richiesta HTTP: `cancelPermission` e `{ kind: 'permission_cancelled', sessionId, requestId }`.
  - WebSocket: messaggio client `terminal-hooks.watch` `{ sessionId: string | null }`; `chat.permission-response` con `isHookRequest(requestId)` → `resolvePermission(requestId, allow ? {behavior:'allow'} : {behavior:'deny', message: "Negato dall'utente dalla chat"})`, con campo extra opzionale `deferToTerminal: true` → `resolvePermission(requestId, null)`; poi `{ kind: 'permission_resolved', sessionId, requestId }` ai watcher. I client che si chiudono escono dal registro.
  - `sessionId` in uscita è l'id dell'app (`sessionsDb.getSessionByProviderSessionId(provider).session_id`); id sconosciuto → nessun watcher.

- [ ] **Step 1: test del registro** — `openPermission` poi `resolvePermission(id, {behavior:'allow'})` risolve la promessa con quella decisione; un secondo `resolvePermission` restituisce false e non cambia l'esito; `cancelPermission` risolve con `null`; `hasWatcher` è vero solo dopo `watchSession(c, s)` e torna falso dopo `watchSession(c, null)`; `isHookRequest` vero per gli id di `openPermission`.
- [ ] **Step 2:** `npm test -- --test-name-pattern claude-hooks` → FAIL (moduli mancanti).
- [ ] **Step 3:** implementa registro e token.
- [ ] **Step 4: test delle rotte** (stile di `server/modules/agent/tests/agent.routes.test.ts`): 401 senza token o con token errato; 403 da indirizzo non loopback; `permission-request` senza watcher → `{decision:null}` immediato; con watcher e `resolvePermission(allow)` → `{decision:{behavior:'allow'}}`; id di Claude tradotto nell'id dell'app nell'evento; chiusura della richiesta → `permission_cancelled` trasmesso; due risposte → la seconda ignorata e `permission_resolved` trasmesso una volta.
- [ ] **Step 5:** implementa rotte, montaggio e i due case WebSocket.
- [ ] **Step 6:** `npm test` e `npm run typecheck` → PASS.
- [ ] **Step 7:** commit `claude-hooks: endpoint locale e registro per avvisi e permessi del terminale`.

### Task 3: Script dell'hook `cloudcli-claude-hook`

**Files:**
- Create: `server/modules/claude-hooks/hook-cli.ts` (compilato in `dist-server/server/modules/claude-hooks/hook-cli.js`)
- Test: `server/modules/claude-hooks/tests/hook-cli.test.ts`

**Interfaces:**
- Consumes: endpoint e descrittore del Task 2.
- Produces: `runHook(stdinText: string, deps: { readDescriptor(): Promise<{port:number;token:string} | null>; post(url: string, body: unknown, token: string, timeoutMs: number): Promise<unknown> }): Promise<string>` che restituisce il testo da scrivere su stdout ('' = nessun output). L'eseguibile chiama `runHook`, scrive il risultato ed esce sempre 0.

- [ ] **Step 1: test** — `Notification` → post a `/notification` con timeout 2000, risultato ''. `PermissionRequest` con risposta `{decision:{behavior:'allow'}}` → stdout esattamente il JSON allow dei Global Constraints; con `deny` → il JSON deny con `message`; con `{decision:null}`, descrittore mancante, errore di rete, stdin non JSON o evento sconosciuto → ''. Timeout del post per `PermissionRequest` = 590000.
- [ ] **Step 2:** esegui il test → FAIL.
- [ ] **Step 3:** implementa con `fetch` e `AbortSignal.timeout`.
- [ ] **Step 4:** test → PASS; `npm run build:server` e controlla che esista `dist-server/server/modules/claude-hooks/hook-cli.js`.
- [ ] **Step 5:** commit `claude-hooks: script per gli hook Notification e PermissionRequest`.

### Task 4: Installazione degli hook in `~/.claude/settings.json`

**Files:**
- Create: `server/modules/claude-hooks/claude-hooks.installer.ts`
- Modify: `server/modules/claude-hooks/claude-hooks.routes.ts` (rotte autenticate: montate anche sotto `authenticateToken` come `/api/claude-hooks-settings`)
- Test: `server/modules/claude-hooks/tests/claude-hooks.installer.test.ts`

**Interfaces:**
- Produces: `getHookStatus(settingsPath?): Promise<{ installed: boolean }>`, `installHooks(settingsPath?): Promise<void>`, `uninstallHooks(settingsPath?): Promise<void>`. Default `settingsPath` dal helper esistente in `server/shared/utils.ts` (riga ~59). Rotte: `GET /api/claude-hooks-settings` → `{installed}`, `POST .../install`, `POST .../uninstall`.
- Voce scritta, per ciascun evento `Notification` e `PermissionRequest`: `{ "matcher": "*", "hooks": [{ "type": "command", "command": "\"<process.execPath>\" \"<percorso assoluto di hook-cli.js>\" cloudcli-claude-hook", "timeout": 600 }] }` (`timeout` 10 per `Notification`).

- [ ] **Step 1: test** (su file temporanei) — install su file assente crea `{hooks:{Notification:[…],PermissionRequest:[…]}}`; su file con altri hook e chiavi li conserva identici e aggiunge le voci; due install di fila non duplicano (la voce col marcatore viene sostituita); crea `settings.json.cloudcli-bak` solo la prima volta; uninstall toglie solo le voci col marcatore e gli array rimasti vuoti; JSON non valido → errore e file invariato; `getHookStatus` riflette lo stato.
- [ ] **Step 2:** test → FAIL. **Step 3:** implementa. **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** commit `claude-hooks: installazione e rimozione degli hook nelle impostazioni di Claude Code`.

### Task 5: Client — nascondere il terminale

**Files:**
- Modify: `src/shared/uiPreferences.ts` (`chatShellSplitHideShell: boolean`, default false), `src/shared/tests/uiPreferences.test.ts`, `src/modules/project-workspace/WorkspaceHeader.tsx` (pulsante con icona `PanelRightClose`/`PanelRightOpen`, visibile solo con `isSplitView`; prop `isShellHidden`, `onToggleShellHidden`), `src/modules/project-workspace/WorkspaceMain.tsx`, `src/modules/shell/hooks/useShellTerminal.ts`, `src/modules/shell/Shell.tsx` / `StandaloneShell.tsx` (prop `isVisible?: boolean`, default true), locales `common.json` (`splitView.hideShell`, `splitView.showShell`)
- Test: `src/modules/project-workspace/tests/workspaceSplitView.test.tsx`, `src/modules/shell/tests/shellHiddenFit.test.ts`

**Interfaces:**
- Produces: `isShellHidden = isSplitView && chatShellSplitHideShell`; `WorkspaceMain` espone a `ChatInterface` la prop `onShowShell: () => void` (mette `chatShellSplitHideShell` a false) usata dal Task 6.
- Regola di fit: in `useShellTerminal` una funzione `fitAndReport()` usata da tutti e tre i punti di fit; non fa niente se `isVisible` è false o se il contenitore ha `clientWidth === 0 || clientHeight === 0`; quando `isVisible` passa da false a true chiama `fitAndReport()` una volta.

- [ ] **Step 1: test** — con split e `chatShellSplitHideShell` la Shell è nel DOM ma nascosta (`hidden`), il divisore non c'è, la chat ha larghezza piena, `chatTerminalInput.bridge.isReady()` resta vero; il pulsante cambia la preferenza; `fitAndReport` con contenitore 0×0 o `isVisible=false` non manda `resize`; il passaggio a visibile manda esattamente un `resize`.
- [ ] **Step 2:** `npm run test:client -- workspaceSplitView shellHiddenFit` → FAIL. **Step 3:** implementa. **Step 4:** → PASS, più `npm run typecheck`.
- [ ] **Step 5:** commit `split view: nascondere il terminale lasciandolo collegato`.

### Task 6: Client — avvisi e Consenti / Nega in chat, attivazione degli hook

**Files:**
- Modify: `src/modules/chat/hooks/useChatRealtimeHandlers.ts` (case `terminal_attention`), `src/modules/chat/composer/PermissionRequestsBanner.tsx` (pulsante "Rispondi nel terminale" quando `request.context?.source === 'terminal-hook'`), `src/modules/chat/hooks/useChatComposerState.ts` (risposta con `deferToTerminal`), `src/modules/chat/ChatInterface.tsx` (riquadro di attenzione e prop `onShowShell`, `isTerminalMirror`), `src/modules/project-workspace/WorkspaceMain.tsx` (invio di `terminal-hooks.watch` con l'id della sessione quando `isSplitView`, `null` quando esce o cambia sessione; proposta di attivazione), locales `chat.json` e `common.json`
- Create: `src/modules/chat/composer/TerminalAttentionNotice.tsx`, `src/modules/project-workspace/TerminalHooksPrompt.tsx` (riga sotto l'intestazione: "Abilita gli avvisi dei permessi del terminale" [Abilita] [Non ora], mostrata in split quando `GET /api/claude-hooks-settings` dice `installed:false` e l'utente non ha scelto "Non ora" in questa sessione del browser); voce in Impostazioni accanto all'opzione della vista affiancata per abilitare/disabilitare.
- Test: `src/modules/chat/tests/terminalHookPermissions.test.tsx`, `src/modules/project-workspace/tests/terminalHooksPrompt.test.tsx`

**Interfaces:**
- Consumes: eventi del Task 2, `onShowShell` del Task 5, rotte del Task 4.
- Testi (it): attenzione `permission_prompt` → "Claude chiede un permesso nel terminale"; `idle_prompt` → "Claude aspetta una tua risposta"; altri → il `message`. Pulsante "Mostra terminale". Banner permesso: titolo "Claude chiede di usare {{tool}}", pulsanti "Consenti", "Nega", "Rispondi nel terminale".

- [ ] **Step 1: test** — `terminal_attention` della sessione aperta mostra l'avviso col testo giusto, di un'altra sessione no; l'avviso sparisce a un nuovo `externalMessageUpdate` e al clic su "Mostra terminale" (che chiama `onShowShell`); `permission_request` con `context.source:'terminal-hook'` mostra i tre pulsanti; Consenti invia `chat.permission-response` con `allow:true`, Nega con `allow:false`, Rispondi nel terminale con `deferToTerminal:true` e chiama `onShowShell`; `permission_resolved` toglie il banner; entrare in split manda `terminal-hooks.watch` con l'id, uscire manda `null`; prompt di attivazione: Abilita chiama `POST /install` e sparisce, Non ora sparisce senza chiamate.
- [ ] **Step 2:** test → FAIL. **Step 3:** implementa. **Step 4:** `npm run test:client`, `npm run typecheck`, `npm run lint` → PASS.
- [ ] **Step 5:** commit `split view: avvisi del terminale e permessi dalla chat`.

### Task 7: Build e uso nell'app desktop, prova completa

**Files:** nessun file del repo; variabile d'ambiente dell'utente.

- [ ] **Step 1:** `npm ci` e `npm run build` in `D:\Claude\claudecodeui` → esiste `dist-server\server\index.js` e `dist\index.html`.
- [ ] **Step 2:** chiudi l'app CloudCLI (solo se l'utente conferma), imposta `[Environment]::SetEnvironmentVariable('ELECTRON_SERVER_ENTRY','D:\Claude\claudecodeui\dist-server\server\index.js','User')`, riapri l'app.
  Expected: `~/.cloudcli/local-server.json` ha `appRoot` = `D:\Claude\claudecodeui`; l'interfaccia si carica e mostra il pulsante della vista affiancata.
- [ ] **Step 3: prova a mano** — sessione Claude Code esistente, vista affiancata, Abilita gli avvisi; nascondi il terminale; da chat chiedi un comando che richiede permesso (modalità normale): compare il banner; Consenti → il comando gira; ripeti con Nega → Claude riceve il rifiuto; ripeti con Rispondi nel terminale → il terminale si mostra con la richiesta normale; ridimensiona la finestra col terminale nascosto e poi mostralo → TUI intatta; chiudi CloudCLI e lancia `claude` da un terminale qualsiasi → i permessi funzionano come sempre.
- [ ] **Step 4:** riferisci all'utente come tornare al server ufficiale (togliere la variabile) e come togliere gli hook (Impostazioni).
