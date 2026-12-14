# Chat affiancata alla Shell (specchio + scrittura nel terminale)

Stato: da approvare. Nessun codice scritto.

## Intento

Chi lavora con `claude` nella scheda Shell vuole vedere, nella chat della stessa sessione e affiancata al terminale, la conversazione resa come messaggi. Vuole anche poter scrivere dalla chat, con il testo che arriva nel terminale, così le funzioni della TUI di Claude Code (modalità plan, shift+tab, permessi, slash command) restano intatte.

## Obiettivi

- Chat e Shell visibili insieme per la stessa sessione.
- La chat si aggiorna da sola mentre il terminale lavora (specchio).
- Il compositore della chat invia il testo al terminale della sessione.

## Non-obiettivi

- Nessuna lettura o interpretazione del testo del terminale (output ANSI).
- Nessuno streaming token per token nella chat: i messaggi compaiono completi.
- Permessi, menu e selettori della TUI non vengono riprodotti nella chat: restano nel terminale.
- Nessuna incolla di immagini direttamente nel terminale: la TUI legge gli appunti del sistema, non quelli del browser.

## Anti-obiettivo

Due scrittori sulla stessa sessione. In modalità affiancata il compositore non avvia mai una esecuzione propria della chat (percorso `chat-run-registry`): scrive solo nel terminale.

## Come funziona oggi (verificato nel codice)

- Il server osserva `~/.claude/projects/**/*.jsonl` con chokidar (`sessions-watcher.service.ts`) e trasmette `session_upserted`, raggruppato in 0,5–2 s. L'evento porta solo i dati della barra laterale, non i messaggi.
- Correzione emersa in esecuzione: la chat ricarica già gli ultimi messaggi quando la trascrizione della sessione aperta cambia su disco (`useProjectsState` → `externalMessageUpdate` → `requestLatestMessages`), purché la chat sia attiva. In split basta tenerla attiva.
- Chat e Shell sono schede esclusive (`WorkspaceMain.tsx`).
- La Shell accetta `{type:'input', data}` e fa `shellProcess.write(data)` sul PTY (`shell-websocket.service.ts`).

## Approcci considerati

1. **Split Chat|Shell con specchio e scrittura nel terminale** (scelto).
2. Interpretare il testo del terminale: scartato, fragile.
3. Solo aggiornamento automatico senza affiancamento: scartato, non risponde alla richiesta.

## Design

1. **Layout**: un'opzione "affianca" nell'area di lavoro mostra Chat e Shell nello stesso momento, con divisore ridimensionabile. Le schede restano com'erano.
2. **Specchio**: in split la chat resta attiva, quindi il percorso esistente la ricarica a ogni modifica della trascrizione. Ritardo atteso 0,5–2 s.
3. **Scrittura**: in modalità affiancata il compositore invia al PTY della sessione il testo seguito da Invio. Il testo su più righe va come incolla "bracketed paste" prima dell'Invio. Un interruttore "Invia al terminale", attivo per default in questa modalità, permette di disattivare la scrittura e lasciare lo specchio in sola lettura.
4. **Allegati e immagini incollate**: il compositore li carica come oggi (`~/.cloudcli/assets`, già verificati dal server) e li invia al terminale come percorsi assoluti in coda al testo: percorso semplice per le immagini, `@percorso` per gli altri file. Primo passo del piano: una prova che la TUI carichi davvero l'immagine dal percorso.
5. **Gating**: il compositore è disabilitato se per la sessione non esiste un terminale attivo, con messaggio che invita ad avviarlo.
6. **Interazione con il branch `feat/chat-quote-reply`**: la citazione inserisce testo nel compositore, quindi funziona senza modifiche anche in questa modalità.

## Scelte mie (da correggere)

- Prima versione solo per Claude Code; Codex, Cursor e OpenCode dopo, perché hanno comandi di ripresa e file di sessione diversi.
- Bracketed paste per il testo multiriga.
- Interruttore attivo per default.
- Percorsi assoluti per gli allegati; nei sandbox Docker i percorsi dell'host non esistono nel terminale, caso da gestire o escludere nel piano.

## Rischi e punti aperti per chi costruisce

- Se la TUI è su un menu o un permesso, il testo inviato finisce lì: la chat non può saperlo. Accettato, il terminale è sempre visibile accanto.
- Sessione nuova senza id: non si aggancia in automatico. Il terminale è identificato da progetto + id sessione, quindi selezionare la sessione dopo farebbe ripartire la Shell con `claude --resume` lasciando acceso il processo originale (comportamento già presente nella scheda Shell). Per lo split conviene partire da una sessione esistente.
- Come il frontend trova il PTY giusto per una sessione (mappa per progetto e sessione lato server) non è stato verificato a fondo.
