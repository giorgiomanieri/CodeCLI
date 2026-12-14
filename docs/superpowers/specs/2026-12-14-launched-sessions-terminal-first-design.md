# Sessioni avviate annidate nella barra laterale e sessioni nuove sempre nel terminale

Stato: approvato dall'utente il 14/12 in conversazione (barra laterale: "si procedi"; avvio nel terminale: richiesta esplicita). Segue `2026-12-14-hidden-shell-permission-alerts-design.md`.

## 1. Sessioni avviate annidate

### Intento
Chi lavora con una sessione "regista" (per esempio Regia nel progetto Pianeta) che avvia altre sessioni con `start_session` (Clima, Vista, Figure…) vuole vedere sotto ogni sessione principale una tendina, facile da riconoscere, con le sessioni che ha avviato, invece di un unico elenco piatto.

### Cosa c'è nei dati (verificato sulle trascrizioni di D:\Pianeta)
- La sessione che avvia ha nella trascrizione un `tool_use` `mcp__ccd_session__start_session` con `input.title` e `input.name`, e il `tool_result` "Started session \"<titolo>\" (session_id: local_…, name: <nome>)".
- Ogni trascrizione della sessione avviata ha `agentName` = il titolo, e il primo messaggio utente è `<cross-session-message from="local_…">` (l'id della sessione di Claude Desktop che l'ha avviata).
- Una sessione di Claude Desktop è spezzata in più `.jsonl` (uno per ripresa), quindi lo stesso titolo compare più volte.
- L'id `local_…` non compare in un campo della trascrizione del padre: il legame si ricava dal titolo.

### Design
- **Server**: nell'indicizzazione delle sessioni Claude (sincronizzatore delle sessioni) si ricavano due fatti per file: i titoli avviati (`startedTitles` con l'ora del `tool_result` riuscito) e, per una trascrizione il cui primo messaggio utente è un `cross-session-message`, il proprio `agentName`. Padre di una sessione avviata = la sessione dello stesso progetto che ha avviato quel titolo con l'ora più recente non successiva all'ora di creazione della figlia; nessun candidato = nessun padre. Il risultato va in una colonna nuova `launched_by_session_id` della tabella `sessions` (migrazione), ed esce nei dati della barra laterale (`launchedBySessionId`) e in `session_upserted`.
- **Barra laterale**: `projectSessionTree` raggruppa per `launchedBySessionId` oltre che per fork. Sotto il padre, una riga "▸ N sessioni avviate", chiusa per default, che apre l'elenco rientrato. Ogni figlia mostra il titolo (`agentName`), l'etichetta "avviata" e il pallino di stato già esistente. Le figlie non compaiono più al primo livello. Lo stato aperto/chiuso resta per sessione del browser. I fork restano come oggi.
- Una figlia il cui padre è archiviato o non c'è torna al primo livello.

## 2. Sessioni nuove sempre nel terminale

### Intento
Ogni sessione nuova di Claude Code, anche se iniziata scrivendo nella chat, deve girare come `claude` nel terminale di CloudCLI, così valgono Code Mode e le altre impostazioni dell'utente. La chat resta specchio e tastiera.

### Design
- **Impostazione** "Avvia le sessioni nuove nel terminale" (preferenza `newSessionsInTerminal`, attiva per default per Claude Code su desktop). Spenta, tutto come prima.
- **Id assegnato prima**: alla prima invio dal compositore di una sessione nuova (o al pulsante Nuova sessione), il client chiede al server di creare la sessione dell'app con un id di Claude generato (`randomUUID`). Il server crea la riga (`createAppSession` con `provider_session_id` = quell'uuid) e restituisce l'id dell'app.
- **Avvio**: la Shell parte per quell'id dell'app. Se la trascrizione di Claude non esiste ancora, il comando è `claude --session-id <uuid>` (con gli stessi flag di oggi), non `--resume`. La chiave del terminale (`progetto_idApp`) è quella definitiva dall'inizio: quando la trascrizione compare, nessun riavvio e nessun secondo processo.
- **Testo**: il client apre la vista affiancata su quella sessione e, appena il terminale è pronto, manda il testo scritto come oggi (ponte d'ingresso). La chat si riempie con lo specchio.
- Codex, Cursor e OpenCode restano sul percorso di prima.

## Non-obiettivi
- Nessun cambio al modo in cui Claude Desktop salva le sessioni.
- Nessun raggruppamento per id `local_…`.

## Anti-obiettivi
- Mai due processi `claude` sulla stessa sessione.
- Una sessione senza padre riconosciuto non deve sparire dalla barra laterale.

## Approcci
- Sottosessioni: (scelto) legame dal titolo di `start_session`; scartato il raggruppamento per `local_…`, perché nella trascrizione del padre quell'id non c'è.
- Avvio: (scelto) id assegnato prima con `--session-id`; scartato "agganciare dopo" la trascrizione nuova a un terminale `default`, perché bisogna indovinare quale file appartiene a quale terminale.

## Lasciato a chi costruisce
- Dove salvare `startedTitles` durante l'indicizzazione (una passata sola sul file).
- Il testo esatto delle etichette (en, it).
