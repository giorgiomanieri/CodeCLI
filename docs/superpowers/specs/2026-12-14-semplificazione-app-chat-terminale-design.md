# Semplificazione dell'app: solo locale, chat unica sul terminale, aspetto curato

Data: 2026-12-14 · Repo: fork `giorgiomanieri/claudecodeui` (D:\Claude\claudecodeui)

## Intento

L'app companion di CloudCLI è troppo complicata: launcher con "ambienti" (locale, cloud cloudcli.ai, SSH, IDE), account cloud, schede, 23 canali IPC. All'utente serve solo: aprire l'interfaccia del server locale, scrivere nella chat, avere server MCP e plugin, usarla anche da altri dispositivi in LAN. Chat e terminale oggi sono due viste affiancate: devono diventare una cosa sola, una chat che scrive direttamente nel `claude` interattivo del terminale (necessario perché il Code Mode funzioni). In più: barra laterale ad albero progetto → sessione → subagenti, personalizzazione di tema e caratteri, grafica più elegante.

## Obiettivi

1. **App desktop semplificata (Electron)**
   - All'avvio apre direttamente l'interfaccia locale: niente launcher/ambienti. Se il server non risponde su `/health` lo avvia (logica esistente di `electron/localServer.js`), se c'è già si collega.
   - Icona nel tray con menu: Apri, Apri nel browser, Copia indirizzo LAN, Riavvia server, Mostra log, Avvia con Windows, Esci. All'uscita: opzione "lascia acceso il server" (già esiste `keepLocalServerRunning`).
   - Se il server non parte: schermata semplice con errore (ultime righe di log) e pulsante "Riprova".
   - Le notifiche desktop esistenti (`desktopNotifications.js`) restano.
2. **LAN**: il server continua ad ascoltare su `0.0.0.0`; gli altri dispositivi usano il browser con il login esistente (`auth.db`).
3. **Chat unica sul terminale** (approccio scelto, vedi sotto)
   - Ogni sessione della chat è sempre un `claude` interattivo in PTY lato server (come la "modalità terminale" attuale del fork). Il composer scrive nel PTY; i messaggi inviati mentre Claude lavora vengono accodati dal CLI (comportamento attuale).
   - La chat mostra la conversazione leggendo il file JSONL della sessione (ricarica anche quando è occupata, come oggi) e lo strumento in corso dagli hook PreToolUse/PostToolUse/Stop (`server/modules/claude-hooks`).
   - Permessi: hook `PermissionRequest` → card in chat con [Consenti] [Consenti sempre] [Nega]; la risposta torna all'hook. Anche le domande di Claude (AskUserQuestion) e l'approvazione del piano (ExitPlanMode) diventano card con pulsanti.
   - Terminale come pannello di emergenza, chiuso per default, aperto da un pulsante [⌨] nell'intestazione della chat: serve per comandi a menu interattivi (`/model`, `/config`, `/login`) e per sbloccare situazioni che la chat non rappresenta. È lo stesso PTY della chat, non un secondo processo.
   - Quando il terminale mostra un prompt che la chat non sa rappresentare (hook `Notification` / terminal_attention), la chat mostra un avviso con "Apri terminale".
   - Nuova sessione: avvia `claude` nel PTY nella cartella del progetto.
   - Le funzioni del fork restano: domande laterali (/btw) e thread, deleghe, anteprima immagini, testo che scorre dove disponibile.
4. **Barra laterale**
   - Albero: progetti → sessioni (ordinate per ultima attività) → subagenti a tendina, letti da `~/.claude/projects/<progetto>/<sessione>/subagents/agent-*.jsonl`. Aprire un subagente mostra la sua trascrizione in sola lettura.
   - Indicatore "attiva" su sessioni e subagenti in esecuzione. Ricerca in cima (per titolo, e se fattibile nel testo). "+ Nuova sessione" per progetto. Rinomina sessione. Le sessioni fissate (pin) esistenti restano.
5. **Server MCP e plugin**: le schermate di gestione esistenti restano (`src/modules/mcp`, `src/modules/plugins`), ridisegnate con il nuovo stile.
6. **Aspetto**
   - Tema: chiaro / scuro / sistema (esiste), più alcune palette pronte e un colore di accento.
   - Caratteri: famiglia e dimensione separate per interfaccia, chat e terminale (incluso il pannello xterm).
   - Applicazione immediata senza ricaricare; preferenze salvate lato server così valgono su ogni dispositivo.
   - Grafica più elegante, ispirata per funzionalità a Claude Desktop: tipografia curata, spaziature ampie, poche linee, strumenti compressi, intestazioni sobrie.

7. **Icone animate di stato** (richiesta dell'utente): in chat (accanto all'ultimo messaggio / nell'intestazione) e nella barra laterale (su sessioni e subagenti) un'icona animata dice cosa sta facendo l'agente: *pensa* (turno iniziato, nessun output), *scrive* (testo in arrivo), *usa uno strumento* (nome dello strumento + secondi, da PreToolUse/PostToolUse), *aspetta te* (permesso o domanda in attesa), *fermo* (nessuna animazione). Animazioni sobrie, rispettano `prefers-reduced-motion`.

8. **Contatore dei token** (richiesta dell'utente): sotto ogni risposta di Claude i token di quella risposta (ingresso, uscita, cache letta/scritta, in forma compatta, es. "↑ 1,2k · ↓ 340 · cache 18k"), e nell'intestazione della chat il totale della sessione dall'inizio. Dati letti dal campo `usage` dei messaggi del JSONL della sessione (funziona anche per le sessioni del terminale); si aggiorna quando il file cambia. Il contatore esistente della finestra di contesto (`TokenUsageSummary`) resta.

9. **Zoom sulle immagini** (richiesta dell'utente): un'immagine della chat aperta a schermo intero si può ingrandire (rotellina, pinch, doppio clic/tap, pulsanti) e spostare.

10. **Player audio e video** (richiesta dell'utente): se l'agente cita o produce file audio o video, la chat mostra un player nativo (senza riproduzione automatica), come oggi fa con le immagini.

## Non obiettivi

- cloudcli.ai, account cloud, ambienti remoti, SSH/IDE, schede multiple, deep link `cloudcli://`: rimossi dall'app desktop.
- Nessuna chat via SDK per l'uso normale (escluderebbe il Code Mode).
- Nascosti dall'interfaccia (proposta accettata dall'utente): editor di codice, albero dei file, pannello git, TaskMaster, PRD. Il codice può restare nel repo ma non compare nella UI.

## Anti-obiettivi

- Una chat che a volte si blocca perché il terminale nascosto aspetta un input che la chat non mostra.
- Perdere una qualsiasi delle funzioni del fork già fatte.
- Un'app che richiede passi per arrivare alla chat (scelta ambiente, login cloud).

## Vincoli

- Il Code Mode richiede che i messaggi passino dal `claude` interattivo nel terminale.
- Windows 11 come piattaforma principale (node-pty, tray Windows, avvio con Windows).
- Uso via LAN da browser di telefono/tablet: l'interfaccia deve funzionare anche su schermi piccoli.
- Costruire sulla base esistente (React + Vite + Tailwind, server TypeScript, Electron).

## Approcci considerati

1. **Solo chat, PTY nascosto sotto (scelto).** Input al PTY, output dal JSONL + hook, permessi via hook come pulsanti, terminale come pannello di emergenza. Contro: il testo compare a blocchi quando viene scritto nel file, non carattere per carattere; i menu interattivi del TUI richiedono il pannello.
2. Ricostruire la chat leggendo lo schermo del terminale. Scartato: fragile a ogni aggiornamento del TUI di Claude Code.
3. Chat via Agent SDK (come CloudCLI di base). Scartato: niente Code Mode.

## Decisioni dell'utente

- Solo locale, niente cloudcli.ai né account cloud.
- Uso anche in LAN.
- Chat e terminale non distinti: approccio 1, terminale solo come emergenza.
- Tenere le proprie funzioni, server MCP e gestione plugin.
- Personalizzazione tema e caratteri; grafica più elegante.

## Dettagli emersi dalla revisione

- **Ciclo di vita del PTY** (dal codice esistente, `server/modules/websocket/services/shell-websocket.service.ts`): un PTY per sessione, lanciato con `claude --resume <id>` (o `--session-id` per una sessione nuova). Senza client e senza attività resta vivo 30 minuti, poi si chiude; il riavvio del server chiude i PTY e la sessione riprende alla prossima apertura con `--resume` (il JSONL resta). Si mantiene così. Scrivere in chat in una sessione il cui PTY è chiuso lo riapre da solo con `claude --resume <id>` e poi invia il messaggio, senza passi in più per l'utente; la chat mostra "Riprendo la sessione…" nel frattempo. *Mia scelta:* l'indicatore "attiva" = PTY vivo e turno in corso (hook Stop non ancora arrivato).
- **Inventario funzioni del fork**: chat in modalità terminale, hook strumento in corso, card permessi (PermissionRequest), domande laterali /btw con thread (girano fuori dal terminale, restano così), deleghe, anteprima immagini della sessione, testo che scorre (percorso SDK, resta dove si applica). Il costruttore verifica ognuna con i test esistenti prima e dopo.
- **Hook**: si usa l'installer esistente (`claude-hooks.installer.ts`) nei settings utente, con token (`claude-hooks.token.ts`). Claude Code installato: 2.1.346. Per sessioni lanciate fuori dall'app gli hook non fanno nulla se il server non le conosce (comportamento attuale).
- **Sicurezza LAN**: endpoint hook protetto dal token; le card di permesso le può rispondere qualsiasi utente autenticato (installazione monoutente).
- **Preferenze di aspetto** *(mia scelta)*: salvate sul server, uguali ovunque; la dimensione dei caratteri ha un override per dispositivo (telefono).
- **Tray e server** *(mia scelta)*: "Riavvia server" ed "Esci" agiscono solo sul server avviato dall'app (PID nel marker `~/.cloudcli/local-server.json`); su un server avviato a mano l'app si collega soltanto e lo dice. "Avvia con Windows" apre l'app nel tray e avvia il server, senza finestra.

- **Più dispositivi sulla stessa sessione** *(decisione dell'utente: condivisa)*: PC e telefono vedono la stessa chat e possono scrivere entrambi; i messaggi vanno nello stesso PTY, in coda. Il server deve permettere più client attaccati allo stesso PTY (oggi uno solo, `session.ws`). Le dimensioni del PTY le decide chi ha aperto il pannello terminale di emergenza, altrimenti restano fisse.

## Linguaggio e stabilità

Si resta su TypeScript/Node + React + Electron (decisione dell'utente su raccomandazione): tutte le funzioni del fork e node-pty sono lì; cambiare linguaggio significherebbe riscrivere tutto. Valutata e scartata l'opzione senza app desktop (server in background + interfaccia installata dal browser): perde tray, notifiche native e comandi rapidi.

Requisito: "stabile e funziona sempre". Quindi:
- una sola strada di avvio (app → server → chat);
- l'app controlla periodicamente `/health` e riavvia il server se si blocca o cade; la chat si ricollega da sola;
- dopo un riavvio le sessioni riprendono con `--resume`;
- test automatici sulle parti critiche: avvio/riavvio server, invio dalla chat al PTY, card permessi, più client sullo stesso PTY.

## Lasciato al costruttore

- Le palette concrete e i caratteri proposti (con fallback di sistema).
- Come rispondere all'hook PermissionRequest/AskUserQuestion (timeout, cosa succede se nessun dispositivo risponde: probabilmente il prompt resta nel terminale).
- La struttura del refactoring di `electron/` (cosa eliminare, cosa fondere).
- Come rappresentare in chat i messaggi di sistema del CLI (compattazione, errori).
