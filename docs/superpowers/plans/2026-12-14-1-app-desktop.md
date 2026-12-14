# App desktop semplificata e stabilità Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** L'app Electron apre direttamente l'interfaccia del server locale, lo tiene in vita con un controllo periodico e offre un menu nel tray; tutto ciò che riguarda cloud, ambienti e schede sparisce.

**Architecture:** Si tiene `LocalServerController` (`electron/localServer.js`) come unico punto di gestione del server, gli si aggiungono proprietà del processo, riavvio e un supervisore. `main.js` diventa un avvio lineare: server → finestra che carica l'URL locale, oppure pagina di errore con "Riprova". Il tray è costruito da una funzione pura testabile.

**Tech Stack:** Electron, Node (ESM), node:test per i moduli pure di `electron/`.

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

## Review Focus

- Server avviato a mano dall'utente prima dell'app: l'app si collega, "Riavvia" e "Esci" non lo toccano e il menu lo dice → test in Task 2 (`isOwnedServer` falso) e Task 4 (voce disabilitata).
- Porta 3001 occupata da un processo non-CloudCLI: l'avvio sceglie un'altra porta, non si collega a quel processo → test in Task 2.
- Il server muore mentre la finestra è aperta: il supervisore lo riavvia e la finestra ricarica quando torna sano, senza mostrare l'errore se il riavvio riesce → test in Task 3.
- Riavvio che fallisce di continuo: dopo 3 tentativi il supervisore smette e la finestra mostra la pagina di errore con le ultime righe di log → test in Task 3.
- App riaperta mentre un server avviato da lei in una sessione precedente è ancora vivo (keep-running): lo riconosce come proprio tramite il file PID → test in Task 2.

---

## File Structure

- Delete: `electron/cloud.js`, `electron/tabs.js`, `electron/launcher/` (index.html, launcher.js, launcher.css).
- Modify: `electron/localServer.js` — bind sempre `0.0.0.0`, proprietà del processo, `restartOwnedServer`, rimozione di `exposeLocalServerOnNetwork` e `themeMode`.
- Create: `electron/serverSupervisor.js` — controllo `/health` periodico e riavvio.
- Create: `electron/trayMenu.js` — `buildTrayMenuTemplate(state, actions)` pura.
- Create: `electron/startup/error.html`, `electron/startup/error.js` — pagina di errore con log e "Riprova".
- Modify: `electron/main.js` — riscritto come avvio lineare.
- Modify: `electron/desktopWindow.js` — finestra unica + tray; via menu ambienti, schede, finestra impostazioni.
- Modify: `electron/viewHost.js` — solo URL locale (o rimosso se la finestra carica l'URL direttamente; scelta del costruttore).
- Modify: `electron/preload.cjs` — un solo bridge `cloudcliDesktop` per la pagina di errore + bridge notifiche esistente.
- Modify: `electron/desktopNotifications.js` — sganciato dall'account cloud.
- Modify: `package.json` — script `test:electron`, rimozione del protocollo `cloudcli` da `build`.
- Test: `electron/tests/*.test.js` (nuova cartella).

### Task 1: Togliere cloud, ambienti, schede e launcher

**Files:**
- Delete: `electron/cloud.js`, `electron/tabs.js`, `electron/launcher/`
- Modify: `electron/main.js`, `electron/desktopWindow.js`, `electron/preload.cjs`, `electron/desktopNotifications.js`, `package.json`
- Test: `electron/tests/noCloud.test.js`

**Interfaces:**
- Produces: `DesktopNotificationsController` con opzioni `{ settingsPath, getTargetUrl(): string|null, getAuthToken(): Promise<string|null>, onOpen(url): void }` (niente `getDeviceId`, `getAccountEmail`, `getApiKey`, `getRunningEnvironmentUrls`).

- [ ] **Step 1: Write the failing test** — `electron/tests/noCloud.test.js` (node:test): legge ricorsivamente i file `.js/.cjs/.html` in `electron/` (escluso `tests/`) e `package.json` → `build`; asserisce che nessuno contiene `cloudcli.ai`, `CloudController`, `TabsController`, `launcher/index.html`, `cloudcli://`, `CALLBACK_PROTOCOL`.
- [ ] **Step 2:** aggiungere `"test:electron": "node --test electron/tests/"` a `package.json`; `npm run test:electron` → FAIL con l'elenco dei file.
- [ ] **Step 3:** eliminare i file, togliere da `main.js` tutto ciò che riguarda cloud, ambienti, deep link, schede e i canali IPC relativi (resta solo ciò che serve a Task 4/5); togliere da `desktopWindow.js` menu ambienti, schede, `ensureSettingsWindow`; ridurre `preload.cjs` al bridge notifiche; sganciare `desktopNotifications.js` con le opzioni sopra (il token è quello di login del server locale, ottenuto come oggi per l'ambiente locale); togliere `protocols`/`CFBundleURLSchemes` da `package.json`.
- [ ] **Step 4:** `npm run test:electron` → PASS; `npm run desktop` apre l'interfaccia locale (verifica manuale: nessuna schermata ambienti).
- [ ] **Step 5: Commit** `refactor(desktop): rimuove cloud, ambienti, schede e launcher`

### Task 2: Proprietà del server, LAN sempre attiva, riavvio

**Files:**
- Modify: `electron/localServer.js`
- Test: `electron/tests/localServer.test.js`

**Interfaces:**
- Produces (metodi di `LocalServerController`):
  - `getServerBindHost(): '0.0.0.0'` sempre.
  - `isOwnedServer(): boolean` — vero se il server in uso è stato avviato dall'app (in questa esecuzione o in una precedente).
  - `restartOwnedServer(): Promise<string>` — ferma e riavvia il server proprio, restituisce l'URL; lancia `Error('not-owned')` se non è proprio.
  - `getStartupLogs(): string[]` (esiste).
  - File di proprietà: `~/.cloudcli/desktop-owned-server.json` = `{ pid: number, port: number, startedAt: string }`, scritto quando l'app avvia il server, cancellato a `shutdownOwnedServer`.
- Consumes: il marker `~/.cloudcli/local-server.json` resta in sola lettura (lo scrive il server).

- [ ] **Step 1: Write the failing tests** (node:test, con `spawnServer`, `requestJson` e percorsi iniettabili nel costruttore — aggiungere le opzioni `deps` se mancano):
  - `bindHostIsAlwaysLan`: `getServerBindHost() === '0.0.0.0'` anche con setting `exposeLocalServerOnNetwork: false` nel file.
  - `adoptsOwnedServerFromPreviousRun`: file di proprietà con `pid` vivo e `/health` ok su `port` → dopo `ensureLocalServer()` `isOwnedServer() === true` e nessuno spawn.
  - `manualServerIsNotOwned`: marker con server sano, nessun file di proprietà → `isOwnedServer() === false`; `restartOwnedServer()` rigetta con `not-owned`.
  - `foreignProcessOnPortIsSkipped`: `/health` su 3001 risponde senza `installMode` → lo spawn usa una porta diversa da 3001.
  - `restartOwnedServerRespawns`: server proprio → `restartOwnedServer()` chiama shutdown poi spawn e risolve con il nuovo URL; il file di proprietà ha il nuovo `pid`.
- [ ] **Step 2:** `npm run test:electron` → FAIL.
- [ ] **Step 3:** implementare; togliere i setting `exposeLocalServerOnNetwork` e `themeMode` (la barra del titolo segue `nativeTheme`).
- [ ] **Step 4:** `npm run test:electron` → PASS.
- [ ] **Step 5: Commit** `feat(desktop): server sempre in LAN, proprietà del processo e riavvio`

### Task 3: Supervisore del server

**Files:**
- Create: `electron/serverSupervisor.js`
- Test: `electron/tests/serverSupervisor.test.js`

**Interfaces:**
- Produces: `export class ServerSupervisor` — `new ServerSupervisor({ checkHealth: () => Promise<boolean>, restart: () => Promise<string>, canRestart: () => boolean, intervalMs = 5000, failuresBeforeRestart = 3, maxRestarts = 3, onState: (s) => void, timers? })`; `start()`, `stop()`, `resetFailures()`. Stati emessi: `{ status: 'ok' | 'restarting' | 'down' | 'failed', url?: string, attempts: number }`. `'down'` = server non proprio non risponde (non si riavvia, si riprova il controllo). `'failed'` = superati `maxRestarts` consecutivi.

- [ ] **Step 1: Write the failing tests** (timer finti iniettati):
  - `restartsAfterThreeFailedChecks`: `checkHealth` falso 3 volte → `restart` chiamato 1 volta, stati `restarting` poi `ok` con il nuovo url.
  - `singleBlipDoesNotRestart`: falso, vero, falso, vero → `restart` mai chiamato.
  - `givesUpAfterMaxRestarts`: `restart` rigetta sempre → dopo 3 tentativi stato `failed`, nessun altro tentativo finché `resetFailures()`.
  - `neverRestartsForeignServer`: `canRestart` falso → stato `down`, `restart` mai chiamato, torna `ok` quando `checkHealth` torna vero.
- [ ] **Step 2:** → FAIL. **Step 3:** implementare. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(desktop): supervisore che riavvia il server se cade`

### Task 4: Menu del tray e avvio con Windows

**Files:**
- Create: `electron/trayMenu.js`
- Modify: `electron/desktopWindow.js` (usa il template)
- Test: `electron/tests/trayMenu.test.js`

**Interfaces:**
- Produces: `buildTrayMenuTemplate(state, actions): MenuItemConstructorOptions[]` con `state = { lanUrl: string|null, owned: boolean, serverStatus: 'ok'|'restarting'|'down'|'failed', openAtLogin: boolean, keepServerRunning: boolean }` e `actions = { open, openInBrowser, copyLanUrl, restartServer, showLogs, toggleOpenAtLogin, toggleKeepServerRunning, quit }`.
- Etichette esatte, in ordine: "Apri", "Apri nel browser", "Copia indirizzo LAN", separatore, "Riavvia server", "Mostra log", separatore, "Avvia con Windows" (checkbox), "Lascia acceso il server all'uscita" (checkbox), separatore, "Esci". Una riga di stato disabilitata in cima: "Server: attivo" / "Server: riavvio…" / "Server: non risponde" / "Server: errore", con " (avviato a mano)" se `!owned`.
- "Avvia con Windows" usa `app.setLoginItemSettings({ openAtLogin, args: ['--hidden'] })`; con `--hidden` l'app parte nel tray senza finestra.

- [ ] **Step 1: Write the failing tests:** `labelsInOrder` (le etichette sopra); `restartDisabledWhenNotOwned` (`owned:false` → "Riavvia server" `enabled:false` e stato con "(avviato a mano)"); `copyLanDisabledWithoutLanUrl`; `checkboxesReflectState`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementare e collegare in `desktopWindow.js`; "Mostra log" apre una finestra di testo con `getStartupLogs()` più il log del server proprio. **Step 4:** → PASS.
- [ ] **Step 5: Commit** `feat(desktop): menu del tray essenziale e avvio con Windows`

### Task 5: Avvio lineare e pagina di errore

**Files:**
- Modify: `electron/main.js`, `electron/preload.cjs`
- Create: `electron/startup/error.html`, `electron/startup/error.js`
- Test: `electron/tests/startupFlow.test.js`

**Interfaces:**
- Consumes: Task 2 (`ensureLocalServer`, `isOwnedServer`, `restartOwnedServer`), Task 3 (`ServerSupervisor`), Task 4 (`buildTrayMenuTemplate`).
- Produces: `export async function runStartup({ localServer, showUrl(url), showError({ message, logs }), createSupervisor })` in `main.js` (o `electron/startup/flow.js` se `main.js` non è importabile nei test). Bridge `window.cloudcliDesktop = { getError(): Promise<{message, logs}>, retry(): Promise<void>, showLogs(): void }` esposto solo alla pagina `file:` di errore.

- [ ] **Step 1: Write the failing tests:** `showsUrlWhenServerStarts`; `showsErrorWithLastLogLinesOnFailure` (ultime 20 righe); `retryRunsStartupAgain`; `supervisorFailedShowsError`; `supervisorOkAfterRestartReloadsWindow`.
- [ ] **Step 2:** → FAIL. **Step 3:** implementare: istanza singola, `--hidden` rispettato, finestra che carica direttamente l'URL locale, pagina di errore sobria ("Il server non è partito", log in monospace, pulsanti "Riprova" e "Mostra log"). `before-quit`: se `owned` e `keepServerRunning` → `detachOwnedServer()`, altrimenti `shutdownOwnedServer()`; se non proprio, niente.
- [ ] **Step 4:** `npm run test:electron` → PASS; verifica manuale con `npm run desktop`: (a) server spento → parte e si vede la chat; (b) server già acceso a mano → si collega, stato "(avviato a mano)"; (c) uccidere il processo server → entro ~20 s torna su e la finestra ricarica.
- [ ] **Step 5: Commit** `feat(desktop): avvio diretto sull'interfaccia locale con pagina di errore`
