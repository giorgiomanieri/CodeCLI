# Accesso remoto con Cloudflare e app Android Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chi ha un dominio su Cloudflare prepara il tunnel dalle impostazioni, accoppia un telefono Android una volta e da allora usa CodeCLI dall'app, con notifiche.

**Architecture:** Il server apre una seconda porta solo locale, raggiunta solo dal tunnel, con un controllo che lascia passare i telefoni accoppiati e risponde 404 a tutti gli altri. Le richieste ammesse proseguono nella stessa app Express e nello stesso gateway WebSocket. L'app Android è una WebView con accoppiamento, sblocco e notifiche native; non aggiunge oggetti JavaScript alla pagina, salvo un ascoltatore per i download.

**Tech Stack:** Express, ws, better-sqlite3, web-push, React, Electron; `cloudflared`; Kotlin, AGP 9.5.3, Gradle 9.9.3, `org.unifiedpush.android:connector:3.3.6`, `embedded-fcm-distributor:3.1.0`, `androidx.biometric:biometric:1.1.0`, `com.journeyapps:zxing-android-embedded:4.3.0`.

**Spec:** `docs/superpowers/specs/2026-12-17-cloudflare-android-design.md`

## Global Constraints

- `$backend-module-standards` per `server/`, `$frontend-module-standards` per `src/`.
- Testi in en, it, fr, es, de. Errori del server con un codice tradotto in `apiErrors.json`.
- Mai `--overwrite-dns`; mai leggere o scrivere `~/.cloudflared/config.yml`; ogni comando `cloudflared` riceve `--config` e `--origincert` espliciti, tranne `login`.
- File propri solo in `appDataDir()/cloudflare/`. Chiavi, codici e credenziali mai nei log.
- Rete locale e Tailscale invariati: i loro test esistenti restano verdi senza modifiche.
- Codice di accoppiamento: uso singolo, 5 minuti. Chiave: 256 bit casuali, sul server solo SHA-256.
- Nei test nessun `cloudflared` vero e nessuna scrittura nella vera cartella dati. Mai elementi DOM in `assert.equal`.
- Dopo ogni task: test mirati, `npm run typecheck`, `npm run lint`. `npm test` e `npm run test:client` completi alla fine dei task 3, 5 e 6. Un commit per task.

## Review Focus

- Il PC passa da sospeso ad attivo o cambia rete: il tunnel torna da solo, senza nuovo accoppiamento → task 1.
- Il telefono resta spento per mesi: la sessione è scaduta, la chiave no, e l'app entra senza login → task 3.
- "Scollega" mentre la chat è aperta sul telefono: il collegamento cade subito e la sessione già emessa non vale più, nemmeno in rete locale → task 2 e 3.
- `cloudflared` crea un nome diverso da quello chiesto perché il dominio è un altro: messaggio chiaro e nessun tunnel abbandonato → task 1.
- Cloudflare risponde 502 o 530 perché il PC è spento: l'app riprova e conserva la chiave → task 7.

## File Structure

| File | Responsabilità |
|---|---|
| `server/modules/cloudflare-tunnel/` | Stato, comandi e processo di `cloudflared`; rotte `/api/cloudflare-tunnel` |
| `server/modules/phones/` | Accoppiamento, chiavi, controllo sulla porta del tunnel; rotte `/api/phones` |
| `server/modules/database/repositories/paired-phones.db.ts` | Tabella `paired_phones` |
| `server/modules/auth/`, `server/modules/websocket/` | Sessioni legate al telefono |
| `server/modules/notifications/`, `server/modules/claude-hooks/` | Canale `phone`, fine ed errore, presenza |
| `src/modules/settings/tabs/remote-access/` | Scelta Tailscale o Cloudflare, passi, telefoni |
| `electron/` | Collegamento per l'avvio con Windows |
| `android/` | App |
| `scripts/release/` | APK firmato nella release |

---

### Task 1: Tunnel Cloudflare

**Files:**
- Create: `server/modules/cloudflare-tunnel/{index,cloudflare-tunnel.service,cloudflare-tunnel.process,cloudflare-tunnel.routes}.ts`
- Modify: `server/modules/remote-access/index.ts` (`runCommand` è già esportato)
- Test: `server/modules/cloudflare-tunnel/tests/cloudflare-tunnel.service.test.ts`, `.../cloudflare-tunnel.process.test.ts`

**Interfaces:**
- Produces:
  - `type CloudflareTunnelStatus = { state: 'not-installed' | 'signed-out' | 'no-address' | 'off' | 'connecting' | 'on'; hostname?: string; actionUrl?: string; canInstall: boolean; isInstalling: boolean; hasInstallFailed: boolean; lastError?: string }`
  - `createCloudflareTunnelService(deps): { getStatus(); install(); signIn({ useOtherDomain: boolean }); createAddress(hostname: string); enable(); disable(); remove(); startIfEnabled(tunnelPort: number); stop() }`, tutti `Promise`
  - `createTunnelProcess({ spawn, timers, readPidFile, isOwnProcess }): { start(args: string[]); stop(): Promise<void>; getState(): 'stopped' | 'connecting' | 'connected'; }`
  - `createCloudflareTunnelRouter(service)`: `GET /`, `POST /install`, `/sign-in`, `/address`, `/enable`, `/disable`, `DELETE /`

Decisioni: stato in `cloudflare/state.json` `{ hostname, tunnelId, certPath, isEnabled }`. Autorizzazione: `cloudflare/login-home/.cloudflared/cert.pem` se c'è, altrimenti `~/.cloudflared/cert.pem`. `signIn` esegue `cloudflared tunnel login` con `HOME` e `USERPROFILE` su `cloudflare/login-home`, così non tocca quella dell'utente; `useOtherDomain` cancella prima solo la copia di CodeCLI. Nome del tunnel: `codecli-<8 caratteri casuali>`. La configurazione viene riscritta a ogni avvio con la porta corrente e ha due regole: il nome verso `http://127.0.0.1:<porta>` e `http_status:404`. Avvio: `tunnel --no-autoupdate --config <file> --pidfile <file> run`. Collegato quando l'output contiene `Registered tunnel connection`.

- [ ] **Step 1: Test del servizio** con un finto `run` e una cartella temporanea:
  - `'a new address creates its own tunnel and never overwrites DNS'`: gli argomenti contengono `create`, `route dns`, il nome; nessuno contiene `--overwrite-dns` o `-f`; ogni comando tranne `login` ha `--config` nella cartella di CodeCLI.
  - `'a name already taken leaves nothing behind'`: `route dns` risponde `An A, AAAA, or CNAME record with that host already exists` → codice `CLOUDFLARE_NAME_TAKEN`, eseguito `tunnel delete <id>`, stato `no-address`.
  - `'a name outside the signed-in domain is refused and undone'`: output `Added CNAME codecli.a.it.b.it which will route` per `codecli.a.it` → `CLOUDFLARE_WRONG_DOMAIN` con `params.created === 'codecli.a.it.b.it'`, tunnel eliminato.
  - `'an invalid name is refused before any command'`: `http://x`, `localhost`, `a b.it`, `-x.it` → `CLOUDFLARE_INVALID_NAME`, zero comandi.
  - `'the person\'s own sign-in is reused and never changed'`; `'another domain signs in apart'`: l'ambiente di `login` punta a `login-home`.
  - `'turning off keeps the address; removing deletes only our tunnel'`.
- [ ] **Step 2: Test del processo** con un finto `spawn` e timer finti:
  - `'restarts after 1, 2, 4 ... up to 60 seconds, and from 1 again once connected'`
  - `'stop does not restart'`
  - `'a leftover process is ended only when it is ours'`: PID vivo ma di un altro programma → nessun `kill`.
- [ ] **Step 3:** `npx tsx --tsconfig server/tsconfig.json --test "server/modules/cloudflare-tunnel/tests/*.test.ts"` → FAIL (moduli assenti).
- [ ] **Step 4:** Implementare servizio, processo e rotte. `isOwnProcess`: la riga di comando del PID contiene il percorso della nostra configurazione.
- [ ] **Step 5:** Stesso comando → PASS. Commit `feat: prepare a Cloudflare tunnel of CodeCLI's own`.

### Task 2: Telefoni accoppiati e controllo sulla porta del tunnel

**Files:**
- Create: `server/modules/phones/{index,phones.service,phones.gate,phones.routes}.ts`, `server/modules/database/repositories/paired-phones.db.ts`
- Modify: `server/modules/database/{schema,migrations,index}.ts`, `server/shared/utils.ts`
- Test: `server/modules/phones/tests/phones.service.test.ts`, `.../phones.gate.test.ts`, `server/modules/database/tests/paired-phones.db.integration.test.ts`

**Interfaces:**
- Produces:
  - Tabella `paired_phones(id TEXT PRIMARY KEY, user_id INTEGER, name TEXT, key_hash TEXT UNIQUE, created_at, last_seen_at, push_endpoint TEXT, push_p256dh TEXT, push_auth TEXT)`, con eliminazione a cascata dall'utente
  - `createPhonesService(deps): { createPairing(userId: number): { uri: string; expiresAt: number }; claim(code: unknown, name: unknown, address: string): { key: string; phoneId: string }; findByKey(key: string): PairedPhone | null; exists(phoneId: string): boolean; list(userId: number): PhoneSummary[]; disconnect(phoneId: string): void; savePush(phoneId: string, subscription: unknown): void; trackSocket(phoneId: string, socket: { terminate(): void; once(event: 'close', listener: () => void): void }): void }`
  - `type PhoneSummary = { id: string; name: string; createdAt: string; lastSeenAt: string | null; hasNotifications: boolean }`
  - `createTunnelServer({ phones, app, mainServer }): http.Server`
  - In `server/shared/utils.ts`: `markTunnelSocket(socket)`, `isTunnelRequest(request): boolean`; `isLocalRequest` restituisce `false` per le richieste dal tunnel
  - `createPhonesRouter({ service, authenticateToken, issueSession, getVapidPublicKey })`

Decisioni: cookie `codecli_phone`. QR: `codecli://pair?host=<nome>&code=<codice>`, codice di 128 bit in base64url. `claim`: al massimo 5 errori al minuto per `cf-connecting-ip`. `last_seen_at` si scrive al massimo una volta al minuto. Dal tunnel sono sempre 404 `/api/claude-hooks`, `/api/nested-sessions-mcp`, `/api/browser-use-mcp`, `/api/local`, `/api/agent`; per le modifiche (non `GET`) anche `/api/cloudflare-tunnel`, `/api/remote-access`, `/api/phones/pairing` e `DELETE /api/phones/:id`. Le richieste WebSocket ammesse sono passate con `mainServer.emit('upgrade', request, socket, head)`.

Rotte: `POST /claim`, `POST /session`, `GET /self` e `PUT /push` solo dal tunnel (`self` risponde `{ vapidPublicKey }`); `GET /`, `POST /pairing`, `DELETE /:id` dopo il login. `PUT /push` accetta solo HTTPS con host `fcm.googleapis.com`.

- [ ] **Step 1: Test del servizio:** `'a code works once'`, `'a code ends after five minutes'`, `'a new code replaces the previous one'`, `'five wrong codes pause that address only'`, `'only the hash of the key is stored'` (nessuna colonna contiene la chiave), `'disconnecting closes the open sockets'`, `'a push address outside Google is refused'` (`http://fcm.googleapis.com`, `https://fcm.googleapis.com.evil.it`, `https://127.0.0.1`).
- [ ] **Step 2: Test del controllo** con server veri su porte libere:
  - `'without a key every path answers an empty 404'`: per `/`, `/health`, `/index.html`, `/api/auth/status`, `/api/auth/login`, `/api/phones`, `/sw.js` → stato 404 e corpo lungo 0; handshake WebSocket su `/ws` e `/shell` rifiutato.
  - `'a paired phone reaches the app and the websocket'`
  - `'forged headers never make a tunnel request local'`: `X-Forwarded-For: 127.0.0.1` e assenza dell'intestazione → `isLocalRequest` è `false`.
  - `'the internal and managing routes are closed even to a paired phone'`
  - `'the main port is unchanged'`: `/health` risponde 200 senza cookie.
- [ ] **Step 3:** Eseguire i test → FAIL. **Step 4:** Implementare. **Step 5:** Eseguire → PASS. Commit `feat: pair phones and let only them through the tunnel`.

### Task 3: Sessioni legate al telefono e montaggio

**Files:**
- Modify: `server/modules/auth/{auth.middleware,auth.service,index}.ts`, `server/modules/websocket/services/websocket-server.service.ts`, `server/index.ts`, `src/shared/api.ts`, `src/shared/authToken.ts`, `src/modules/auth/context/AuthContext.tsx`
- Test: `server/modules/auth/tests/phone-session.test.ts`, `src/modules/auth/tests/phoneSession.test.tsx`

**Interfaces:**
- Consumes: `phones.exists`, `phones.trackSocket`, `createTunnelServer`, `startIfEnabled`
- Produces: `generateToken(user: { id; username; phoneId?: string })`; `setPhoneCheck(check: (phoneId: string) => boolean)`; `createWebSocketServer(..., { onPhoneSocket?(phoneId, ws) })`; lato client `isAndroidApp(): boolean` (user agent `CodeCLI-Android/<n>`) e `api.phones.session()`

- [ ] **Step 1: Test del server:** `'a refreshed session keeps its phone'` (sia `X-Refreshed-Token` sia `/refresh`), `'a disconnected phone\'s session is refused over HTTP and WebSocket'`, `'a session without a phone is unaffected'`.
- [ ] **Step 2: Test del client:** `'the app signs in by itself when there is no session'`, `'an expired session is replaced without showing the login'`, `'a browser never asks for a phone session'`, `'a network failure keeps the session'`.
- [ ] **Step 3:** Eseguire → FAIL.
- [ ] **Step 4:** Implementare. `phoneId` viaggia in `req.user`, così ogni rinnovo lo conserva. In `server/index.ts`: dopo `server.listen` aprire il server del tunnel su `127.0.0.1`, porta `0`, poi `startIfEnabled(porta)`; in chiusura fermare prima il tunnel. Un errore del tunnel non blocca l'avvio.
- [ ] **Step 5:** Test mirati, poi `npm test` e `npm run test:client` → PASS. Commit `feat: a paired phone signs in by itself`.

### Task 4: Notifiche al telefono

**Files:**
- Create: `server/modules/notifications/services/phone-notifications.service.ts`, `src/shared/hooks/useSessionPresence.ts`
- Modify: `server/modules/notifications/services/notification-orchestrator.service.js`, `server/modules/claude-hooks/{claude-hooks.routes,claude-hooks.registry,claude-hooks.websocket}.ts`, `server/index.ts`, `src/modules/project-workspace/WorkspaceMain.tsx`, `src/modules/settings/hooks/useSettingsController.ts`, `src/modules/settings/tabs/NotificationsSettingsTab.tsx`, `src/shared/types.ts`
- Test: `server/modules/notifications/tests/phone-notifications.service.test.ts`, `server/modules/claude-hooks/tests/claude-hooks.phone.test.ts`, `src/modules/settings/tests/phoneChannel.test.tsx`

**Interfaces:**
- Produces: `sendPhoneNotification({ userId, payload }): Promise<void>` (urgenza `high`, TTL 3600; 404 e 410 cancellano la registrazione, non il telefono); `notifyUserIfEnabled({ userId, event, only?: 'phone', except?: 'phone' })`; `registry.notePresence(client, isActive: boolean)` e `registry.isInUse(sessionId): boolean`; messaggio `terminal-hooks.presence { active: boolean }`; dipendenze delle rotte `notifyPhone?(sessionId, event: { kind: 'permission'; toolName } | { kind: 'stop' } | { kind: 'error'; error: string })`

Decisioni: canale `phone` acceso se `channels.phone !== false`. La finestra contro i doppioni diventa per canale, così un avviso al telefono non ne toglie uno al PC. `isInUse`: un client che guarda la sessione, non da un subagente, attivo negli ultimi 120 secondi. Il client segnala attività al massimo ogni 30 secondi su tasti, tocchi e scorrimento, e inattività quando la finestra perde il fuoco o è nascosta. Codex e gli altri agenti passano dagli avvisi esistenti e raggiungono anche il telefono.

- [ ] **Step 1: Test del server:** `'a chat left open on the PC still reaches the phone'` (guardata, attiva 121 secondi fa → telefono sì, altri canali no), `'a chat in use stays silent'`, `'a finished turn and a failed one reach only the phone'`, `'one Stop sends one notification'`, `'a phone notification does not suppress the desktop one'`, `'a gone registration is dropped and the phone stays paired'`, `'the event choices apply to the phone'`.
- [ ] **Step 2: Test del client:** `'saving the notification settings keeps the phone channel'`.
- [ ] **Step 3:** Eseguire → FAIL. **Step 4:** Implementare. **Step 5:** Eseguire → PASS. Commit `feat: notify the paired phones`.

### Task 5: Pagina delle impostazioni

**Files:**
- Create: `src/modules/settings/tabs/remote-access/{CloudflarePanel,PairedPhones,RemoteAccessStep}.tsx`, `src/modules/settings/hooks/{useCloudflareTunnel,usePairedPhones}.ts`
- Modify: `src/modules/settings/tabs/RemoteAccessSettingsTab.tsx` (scelta in alto; Tailscale invariato), `src/shared/{api,types}.ts`, `src/modules/i18n/locales/{en,it,fr,es,de}/{settings,apiErrors}.json`, `electron/{main.js,preload.cjs}`
- Test: `src/modules/settings/tests/cloudflarePanel.test.tsx`, `electron/tests/startupBridge.test.js`

**Interfaces:**
- Consumes: `/api/cloudflare-tunnel`, `/api/phones`
- Produces: `window.codecliDesktopStartup: { get(): Promise<boolean>; set(isEnabled: boolean): Promise<boolean> }`, solo per l'origine locale

Decisioni: si apre su Cloudflare se ha già un indirizzo, altrimenti su Tailscale. Il QR di collegamento compare con "Collega un telefono", mostra il tempo rimasto e sparisce quando il telefono si collega o il codice scade. "Scollega" e "Rimuovi configurazione" chiedono conferma; la prima riporta il limite descritto nel progetto, la seconda nomina il record DNS da togliere a mano. Una nota spiega che PC sospeso significa niente collegamento.

- [ ] **Step 1: Test:** `'each step shows alone and follows what happens elsewhere'`, `'a name taken says so and keeps what was typed'`, `'the pairing code goes away when it expires or is used'`, `'disconnecting asks first'`, `'the startup box shows only in the desktop app'`, `'the Tailscale steps are unchanged'`; Electron: `'another origin cannot change the startup setting'`.
- [ ] **Step 2:** Eseguire → FAIL. **Step 3:** Implementare. **Step 4:** Test mirati, `npm run test:client`, `npm run test:electron` → PASS.
- [ ] **Step 5:** Guardare la pagina nell'app in tema chiaro e scuro, larga e stretta. Commit `feat: set up Cloudflare and phones in the settings`.

### Task 6: App Android, accoppiamento e chat

**Files:**
- Create: `android/{settings.gradle.kts,build.gradle.kts,gradle.properties,gradlew,gradlew.bat,gradle/wrapper/}`, `android/app/build.gradle.kts`, `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/kotlin/com/codecli/android/{PairingLink,PairingStore,PcClient,PairActivity,ChatActivity,WebDownloads}.kt`, `android/app/src/main/res/` (icone da `public/icons`, testi nelle cinque lingue)
- Modify: `.gitignore` (`android/.gradle/`, `android/local.properties`, `*.jks`)
- Test: `android/app/src/test/kotlin/com/codecli/android/{PairingLinkTest,PcClientTest}.kt`

**Interfaces:**
- Produces: `PairingLink.parse(text: String): PairingLink?` con `host`, `code`; `PairingStore.{load(): Pairing?, save(Pairing), clear()}`, `data class Pairing(host, key)`; `PcClient.check(): PcState`, `enum PcState { REACHABLE, UNREACHABLE, DISCONNECTED }`

Decisioni: `applicationId com.codecli.android`, `minSdk 26`, `targetSdk 36`, `compileSdk 36.1`, `versionCode 1`. User agent con suffisso `CodeCLI-Android/<versionCode>`. `DISCONNECTED` solo con 404 dal `GET /api/phones/self` e corpo vuoto; tutto il resto (rete assente, 5xx, 530) è `UNREACHABLE`. La chiave si cancella solo quando la persona sceglie un nuovo accoppiamento. Chiave AES-GCM nel Keystore; `allowBackup=false`, niente traffico in chiaro. Microfono concesso solo all'origine accoppiata. Nuovi tentativi dopo 2, 4, 8, poi 15 secondi, e subito al ritorno della rete.

- [ ] **Step 1: Test:** link valido; rifiutati schema diverso, host con porta, percorso o spazi, codice assente; `PcClient` con un server HTTP locale: 200, 404 vuoto, 404 con pagina HTML, 502, 530, connessione rifiutata → stati come sopra.
- [ ] **Step 2:** `cd android && ./gradlew test` → FAIL. **Step 3:** Implementare. **Step 4:** `./gradlew test assembleDebug` → PASS.
- [ ] **Step 5:** Prova su emulatore temporaneo contro un server di prova con dati propri: accoppiamento incollando il link, chat, allegato, microfono, download, rotazione, Indietro, server fermato e riavviato. Commit `feat: an Android app that stays paired with the PC`.

### Task 7: App Android, notifiche, sblocco e aggiornamento

**Files:**
- Create: `android/app/src/main/kotlin/com/codecli/android/{PushReceiver,AppLock,SettingsActivity}.kt`
- Modify: `ChatActivity.kt`, `AndroidManifest.xml`, `src/shared/constants.ts` (`MIN_ANDROID_VERSION_CODE = 1`), `src/App.tsx` (avviso di aggiornamento)
- Test: `android/app/src/test/kotlin/com/codecli/android/{NotificationTargetTest,AppLockTest}.kt`, `src/shared/tests/androidUpdateNotice.test.tsx`

**Interfaces:**
- Consumes: `PUT /api/phones/push { endpoint, keys: { p256dh, auth } }`, `GET /api/phones/self`, payload di `buildNotificationPayload`
- Produces: `NotificationTarget.path(sessionId: String?): String`; `AppLock.isNeeded(isEnabled, lastLeftAt, now): Boolean`

- [ ] **Step 1: Test:** una sessione con caratteri fuori da `[A-Za-z0-9_-]` apre `/`; una valida apre `/session/<id>`; blocco richiesto all'apertura e dopo 5 minuti, non dopo 4:59; nessun blocco se spento; l'avviso di aggiornamento compare solo nell'app e solo sotto la versione minima.
- [ ] **Step 2:** Eseguire → FAIL. **Step 3:** Implementare; registrazione a ogni avvio; richiesta del permesso subito dopo l'accoppiamento; spiegazione se mancano permesso o servizi Google. **Step 4:** Eseguire → PASS.
- [ ] **Step 5:** Su emulatore con Google Play: avviso ad app chiusa, in standby e dopo riavvio; tocco apre la sessione; PC spento e riacceso conserva l'accoppiamento. Commit `feat: notifications and an optional lock in the Android app`.

### Task 8: Pubblicazione e README

**Files:**
- Create: `scripts/release/build-android.js`, `scripts/release/android-certificate.json` (impronta SHA-256, pubblica)
- Modify: `scripts/release/publish-desktop-release.js`, `package.json` (`android:apk`), `README.md`, `README.it.md`
- Test: `electron/tests/androidRelease.test.js`

Decisioni: percorso della chiave e password da `~/.codecli-signing/android.properties`, fuori dal repository. **La chiave si crea insieme all'utente**, che ne conserva la copia. `publish-desktop-release.js` si ferma se manca `release/android/CodeCLI-Android.apk` o se `apksigner verify --print-certs` dà un'impronta diversa. README: passi, PC acceso, limite di 100 MB per invio del piano gratuito di Cloudflare (da verificare sulla documentazione prima di scriverlo), telefono perso.

- [ ] **Step 1: Test:** `'a release without the APK stops'`, `'an APK signed with another key stops'`. **Step 2:** FAIL. **Step 3:** Implementare. **Step 4:** PASS. **Step 5:** Commit `feat: ship the Android app with each release`.

### Task 9: Prova completa

- [ ] **Step 1:** `npm test`, `npm run test:client`, `npm run test:electron`, `npm run typecheck`, `npm run lint`, `npm run build`, `./gradlew test` → tutti verdi.
- [ ] **Step 2:** Chiedere conferma all'utente e il nome da usare, poi creare tunnel e indirizzo veri. Verificare che `~/.cloudflared/config.yml` e i tunnel esistenti siano identici a prima.
- [ ] **Step 3:** Da fuori, senza chiave: `curl` su `/`, `/api/auth/status` e `/health` → 404 vuoto.
- [ ] **Step 4:** Telefono vero in rete mobile: accoppiamento, riavvio del PC e del telefono, sospensione e ripresa, caduta di rete, allegato, microfono, notifica ad app chiusa, "Scollega" con la chat aperta.
- [ ] **Step 5:** Revisione finale dell'intero lavoro. Release solo se l'utente la chiede.
