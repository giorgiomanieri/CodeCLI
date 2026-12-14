# Terminale nascosto, avvisi dei permessi e uso nell'app desktop

Stato: da approvare. Segue `2026-12-14-chat-shell-split-mirror-design.md`.

## Intento

Nella vista affiancata chat + Shell l'utente vuole poter lavorare solo dalla chat: il terminale resta acceso ma non si vede, e il compositore continua a scrivere lì. Usa l'auto mode, quindi i permessi sono rari; quando Claude Code ne chiede uno, o aspetta una risposta, la chat deve dirlo, perché con il terminale nascosto non lo vedrebbe. La funzione deve arrivare anche nell'app desktop CloudCLI che usa ogni giorno.

## Obiettivi

1. Interruttore "Nascondi terminale" nella vista affiancata: la chat occupa tutta la larghezza, il terminale resta collegato e riceve il testo del compositore.
2. Avviso in chat quando Claude Code nel terminale chiede un permesso o aspetta l'utente, con il testo della richiesta e il pulsante "Mostra terminale".
3. L'app desktop installata usa il server del fork.

## Non-obiettivi

- Rispondere ai permessi dalla chat (Consenti / Nega): rimandato, senza vedere il menu si rischia l'opzione sbagliata.
- Leggere il testo del terminale.
- Codex, Cursor, OpenCode: come nel design di partenza, solo Claude Code.
- Modificare l'app desktop o farne una build.

## Anti-obiettivi

- Il terminale nascosto non deve ridimensionarsi a zero colonne: la TUI di Claude si romperebbe.
- Un avviso non deve arrivare a sessioni diverse da quella che l'ha generato.
- L'endpoint degli avvisi non deve essere raggiungibile senza il token locale.

## Approcci per l'avviso (scelto: A, dall'utente)

- **A. Hook `Notification` di Claude Code** (scelto): Claude Code lancia un comando quando chiede un permesso o è in attesa; il comando manda il JSON dell'hook al server locale, che lo gira alla chat della sessione. Preciso e immediato, porta il testo. Richiede una voce in `~/.claude/settings.json`.
- B. Dedurlo dalla trascrizione (strumento chiesto senza risultato dopo N secondi): nessuna impostazione da toccare, ma è una stima, con falsi allarmi e senza testo.

## Design

### 1. Terminale nascosto
- Nuova preferenza `chatShellSplitHideShell` (predefinita: no) accanto a `chatShellSplit`, con il pulsante nell'intestazione dell'area di lavoro, visibile solo in vista affiancata.
- Nascosto: il riquadro della Shell resta montato, con `display:none` o equivalente, insieme al divisore; la chat prende il 100%.
- Mentre è nascosto la Shell non adatta le dimensioni (niente fit né resize verso il PTY se il contenitore misura 0); quando torna visibile si rifà il fit una volta.
- Il ponte d'ingresso (`useShellInputBridge`) resta attaccato, quindi l'invio al terminale e il blocco del compositore senza terminale funzionano come prima.

### 2. Avvisi dei permessi
- **Hook**: in `~/.claude/settings.json` una voce `hooks.Notification` che esegue uno script Node incluso nel server (`cloudcli-claude-hook`). Lo script legge da stdin il JSON dell'hook (`session_id`, `message`, `notification_type`, `cwd`) e fa POST a `http://127.0.0.1:<porta>/api/claude-hooks/notification` con il token. Porta e token li legge da un file sotto `~/.cloudcli`; se il server è spento esce subito con 0, senza bloccare Claude Code.
- **Installazione dell'hook**: quando l'utente attiva la vista affiancata la prima volta, CloudCLI propone "Abilita gli avvisi dei permessi" e, con il sì, aggiunge la voce senza toccare le altre chiavi (scrittura atomica, copia di riserva). Un'opzione nelle impostazioni la toglie.
- **Server**: l'endpoint accetta solo loopback e il token (stesso schema dell'API locale di browser-use), valida i campi e trasmette sul WebSocket un evento `claude_terminal_notification` con `sessionId`, `message`, `type`, `at`.
- **Chat**: se `sessionId` è quello della sessione aperta, mostra un riquadro sopra il compositore: "⚠️ Claude aspetta: <message>" e il pulsante "Mostra terminale" (che toglie il nascondi). Sparisce quando la trascrizione cambia di nuovo (`externalMessageUpdate`) o quando si mostra il terminale. Con il terminale visibile l'avviso compare lo stesso, più discreto.
- Tipi: `permission_prompt` → "chiede un permesso"; `idle_prompt` → "aspetta una tua risposta"; altri → solo il testo.

### 3. App desktop
- L'app carica l'interfaccia dal server locale e accetta un server diverso con la variabile d'ambiente `ELECTRON_SERVER_ENTRY` (`electron/localServer.js`). Si compila il fork in `D:\\Claude\\claudecodeui` e si imposta per l'utente `ELECTRON_SERVER_ENTRY=D:\\Claude\\claudecodeui\\dist-server\\server\\index.js`. Per tornare al server ufficiale basta togliere la variabile.
- Il fork è sulla 1.37.13, l'app sulla 1.37.9: si verifica che si avvii e che l'interfaccia si carichi.

## Scelte mie (da correggere)

- Hook installato da CloudCLI con conferma, non a mano.
- Avviso anche con terminale visibile.
- Lo script dell'hook in Node, perché Node c'è sempre dove gira il server.
- Variabile d'ambiente per il desktop, invece di sovrascrivere `~/.cloudcli/server` (verrebbe cancellato al primo aggiornamento).

## Lasciato a chi costruisce

- Nome e posizione esatti del file con porta e token.
- Dove vive il riquadro dell'avviso nel componente della chat.
- Test: unità per lo script dell'hook, l'endpoint e il filtro per sessione; test del layout per il nascondi; prova manuale nel desktop con un permesso vero.
