# Accesso remoto con Cloudflare e app Android

Stato: da approvare. Data: 2026-12-17.

## Scopo

Chi ha un dominio gestito su Cloudflare apre CodeCLI fuori casa con un'app Android, senza tenere Tailscale sul telefono. CodeCLI prepara il tunnel quasi da solo. Il telefono si accoppia **una volta** e da allora l'app si collega sempre al CodeCLI di quel PC, senza password.

## Obiettivi

- Percorso guidato in Impostazioni > Accesso remoto, accanto a Tailscale.
- Un solo APK per tutti, scaricabile dalle release di GitHub.
- Accoppiamento con un QR; collegamento senza scadenza fino allo scollegamento dal PC.
- Notifiche anche ad app chiusa, con tocco che apre la sessione.

## Fuori dal progetto

- Utenti senza dominio su Cloudflare (restano su Tailscale); indirizzi temporanei `trycloudflare.com`.
- Cloudflare Access, Play Store, iPhone.
- Uso dell'indirizzo Cloudflare da un browser: risponde solo ai telefoni accoppiati.
- Una app collegata a più PC. Più telefoni sullo stesso PC sono invece previsti.

## Da evitare

- Modificare o sostituire tunnel, configurazioni e record DNS già presenti.
- Mostrare il login, o qualsiasi altra pagina, a chi trova l'indirizzo.
- Chiedere di nuovo password o accoppiamento dopo un riavvio, una caduta di rete o un lungo periodo senza uso.
- Cambiare il comportamento di rete locale e Tailscale.

## Vincoli

- CodeCLI può eseguire comandi sul PC: una chiave valida equivale al controllo del PC.
- Il PC deve essere acceso, non sospeso e con CodeCLI (o il suo server) avviato. Altrimenti niente collegamento e niente notifiche.
- Le notifiche richiedono i servizi Google sul telefono.
- Codice in `server/` e `src/` secondo le skill di progetto indicate in `AGENTS.md`. Testi nelle cinque lingue già complete (en, it, fr, es, de).

## Approcci

**Accesso**

| Approccio | Esito |
|---|---|
| A. App leggera con chiave propria | **Scelto dall'utente.** Un APK per tutti, nessuna scadenza, pochi passaggi. Il controllo della chiave è a nostro carico. |
| B. Cloudflare Access davanti a CodeCLI | Scartato: più passaggi a mano e accesso che scade. |
| C. APK che apre Chrome a schermo intero | Scartato: ogni APK è legato a un dominio. |

**Notifiche**

| Approccio | Esito |
|---|---|
| 1. Push di Google con lo standard Web Push | **Scelto dall'utente.** Nessun server nostro. |
| 2. Collegamento sempre aperto | Riserva non necessaria: la prova della 1 è riuscita. |

Prova del 2026-12-17, con un'app usa e getta su un emulatore Android 16 con Google Play: `org.unifiedpush.android:connector:3.3.6` e `embedded-fcm-distributor:3.1.0`, chiave VAPID generata in locale, invio con il pacchetto `web-push` del progetto. Nessun progetto Firebase e nessun account Google. I messaggi sono arrivati in 3-4 secondi a processo terminato, in standby profondo (urgenza `high`) e dopo un riavvio. Non ancora provato su un telefono vero.

## Percorso nelle impostazioni

```
 Tailscale | [Cloudflare]
 ✓ 1 Installa cloudflared
 ✓ 2 Accedi a Cloudflare
 ✓ 3 Indirizzo      codecli.tuodominio.it
   4 Telefoni       [QR: scarica l'app]  [QR: collega]
       Pixel 9      visto 2 minuti fa    [Scollega]
   [ ] Avvia CodeCLI con Windows
   Spegni il tunnel
```

1. **Installa.** Su Windows con winget (`Cloudflare.cloudflared`); altrove un collegamento alla pagina di download. Il passo è già fatto se il programma c'è.
2. **Accedi.** Apre la pagina di autorizzazione di Cloudflare. Se esiste già un'autorizzazione la si riusa; "Usa un altro dominio" ne ottiene una separata per CodeCLI, senza toccare la prima.
3. **Indirizzo.** Si scrive il nome completo. CodeCLI crea un tunnel proprio e il record DNS. Se il nome esiste già, si ferma e chiede un altro nome. Se Cloudflare crea un nome diverso da quello chiesto (dominio non compreso nell'autorizzazione), lo dice, elimina il tunnel appena creato e spiega quale record rimuovere.
4. **Telefoni.** Elenco con nome, ultimo collegamento e "Scollega". Il QR dell'app punta a `https://github.com/giorgiomanieri/CodeCLI/releases/latest/download/CodeCLI-Android.apk`.

La casella di avvio con Windows compare solo nell'app desktop e segue l'impostazione che esiste già nel menu dell'icona; serve un nuovo collegamento tra la pagina e l'app desktop. "Spegni il tunnel" conserva indirizzo e telefoni: riaccendendolo funziona tutto come prima. "Rimuovi configurazione" elimina il tunnel di CodeCLI e scollega i telefoni, e avvisa che il record DNS va tolto a mano dal sito di Cloudflare.

## Tunnel

- File propri in `~/.codecli/cloudflare/`: credenziali e configurazione. Il comando riceve sempre la configurazione in modo esplicito, così non legge quella predefinita dell'utente.
- Lo avvia e lo sorveglia il server di CodeCLI; riparte con attese crescenti se si interrompe e termina con il server. All'avvio si elimina un eventuale processo rimasto, solo se è davvero quello di CodeCLI.
- Il tunnel porta a una **seconda porta, solo locale**, dello stesso server. Tutto ciò che arriva da lì è remoto per definizione, qualunque intestazione contenga, e non vale mai come richiesta locale.

## Accoppiamento e accesso

- Il QR contiene indirizzo e codice casuale: vale una volta, scade dopo 5 minuti e un nuovo QR annulla il precedente. I tentativi errati sono limitati.
- L'app scambia il codice con una chiave casuale da 256 bit. Il server ne conserva solo l'impronta, con nome del telefono e date.
- Sulla porta del tunnel, HTTP e WebSocket senza chiave valida ricevono 404 senza contenuto. L'unica eccezione è lo scambio del codice.
- L'app presenta la chiave come cookie `HttpOnly`, `Secure`, `SameSite=Strict`. Con quella l'interfaccia ottiene da sola la normale sessione, e la rinnova quando è scaduta, invece di mostrare il login.
- Le sessioni ottenute così sono legate al telefono. "Scollega" le rende subito non valide ovunque, chiude i WebSocket aperti e cancella la registrazione alle notifiche.
- Se in futuro CodeCLI permetterà di cambiare la password, il cambio non scollegherà i telefoni.
- Le sessioni sono rinnovate dal server: il legame con il telefono deve restare a ogni rinnovo, altrimenti "Scollega" non le raggiunge.
- Creare QR, scollegare telefoni e modificare il tunnel non è possibile passando dal tunnel: si fa dal PC o dalla rete locale, dopo il login. È una protezione dagli errori, non un confine di sicurezza: chi usa un telefono accoppiato può eseguire comandi sul PC.
- Limite di "Scollega": toglie l'accesso al telefono, ma non annulla ciò che qualcuno ha già fatto sul PC mentre lo usava. La pagina lo dice accanto al pulsante.

## App Android

- Progetto Kotlin in `android/`, Android 8 o successivo, identificativo `com.codecli.android`.
- Primo avvio: "Inquadra il QR", oppure incolla il collegamento. Poi si apre CodeCLI a schermo intero. L'interfaccia arriva dal PC, quindi si aggiorna con CodeCLI.
- La chiave è cifrata con il Keystore di Android ed esclusa dai backup.
- Funzionano allegati (file, foto), microfono, copia negli appunti, scaricamento di file e tasto Indietro. I collegamenti esterni si aprono nel browser; la pagina può navigare solo sull'indirizzo accoppiato, in HTTPS.
- Se il PC non risponde: "PC non raggiungibile", nuovo tentativo automatico e pulsante "Riprova". Se il telefono è stato scollegato lo dice e propone un nuovo accoppiamento. Un errore di rete non cancella mai la chiave.
- Sblocco con impronta (o blocco schermo) facoltativo, spento all'inizio, chiesto all'apertura e dopo 5 minuti in background.
- Quando serve un APK più recente compare un avviso con il collegamento per scaricarlo.

## Notifiche

- Un canale "Telefono" separato da quello dei browser, acceso con l'accoppiamento e modificabile nelle impostazioni delle notifiche. Valgono le scelte già presenti su quali eventi notificare. La pagina delle impostazioni oggi riscrive solo i canali che conosce: va estesa, o il nuovo si perde al salvataggio.
- **Fine ed errore.** Oggi le normali sessioni di Claude, che girano nel terminale, notificano solo le richieste di conferma (`server/modules/claude-hooks/claude-hooks.routes.ts`). Vanno aggiunti la fine del turno e l'errore, dagli eventi `Stop` e `StopFailure`, una volta per turno. Questi nuovi avvisi vanno solo al telefono: browser, desktop e webhook restano come oggi.
- **Sessione aperta altrove.** Oggi una richiesta non viene notificata se un dispositivo qualsiasi mostra quella sessione. Per il telefono la regola cambia: l'avviso si salta solo se la sessione è davanti agli occhi, cioè in una finestra in primo piano usata negli ultimi 2 minuti, sul PC o sul telefono. Gli altri canali non cambiano.
- L'app si registra dopo l'accoppiamento e verifica la registrazione a ogni avvio. Il server accetta solo indirizzi di `fcm.googleapis.com`.
- Testi e cifratura sono quelli attuali; l'invio usa urgenza alta. Google vede che un messaggio è passato, non il contenuto.
- Il tocco apre la sessione.
- Se mancano i servizi Google o il permesso, l'app lo spiega; tutto il resto funziona.

## Pubblicazione

- L'APK è firmato sempre con la stessa chiave, custodita dall'utente fuori dal repository con una copia di sicurezza. Se si perde, gli aggiornamenti richiedono di disinstallare l'app.
- Ogni release contiene `CodeCLI-Android.apk`, anche se non è cambiato: il QR punta sempre all'ultima. La pubblicazione si interrompe se manca o se la firma non è quella attesa.
- README in inglese e italiano aggiornati.

## Verifica

- Test automatici: tunnel con un finto `cloudflared`; codice usato, scaduto e sostituito; ogni rotta e WebSocket sulla seconda porta senza chiave; scollegamento con sessione aperta; rete locale e Tailscale invariati; canale delle notifiche, con sessione aperta e inattiva sul PC.
- Prova completa su un telefono vero in rete mobile: accoppiamento, riavvio di PC e telefono, caduta di rete, allegato, microfono, notifica ad app chiusa, scollegamento. Crea un tunnel e un record DNS nell'account dell'utente: si chiede conferma prima di farla.

## Lasciato a chi costruisce

Struttura dei moduli e delle tabelle, libreria per leggere il QR, tempi di attesa, formato del collegamento nel QR, aspetto di dettaglio delle schermate (coerente con la pagina Tailscale), ordine dei lavori.

## Modifiche dopo la prima prova sul telefono

Decise dall'utente il 2026-12-17; valgono al posto di quanto scritto sopra.

- **Notifiche solo per le domande.** Il telefono avvisa per una richiesta di conferma, per una domanda di Claude e per un turno che finisce con una domanda. Fine del lavoro ed errori non avvisano più.
- **Fotocamera.** La graffetta propone "Scatta una foto" o "Scegli un file".
- **Microfono.** Nell'app è sempre accanto alla graffetta e usa il riconoscimento vocale di Android, senza chiavi. Se su quel telefono è configurato un servizio vocale, usa quello. Il testo finisce nella casella, da rileggere.
- **Aggiornamento dell'app.** L'app legge `CodeCLI-Android.json` dall'ultima versione pubblicata su GitHub, al massimo una volta l'ora, scarica l'APK più recente, ne controlla l'impronta SHA-256 e propone l'installazione, al massimo una volta al giorno. Android accetta solo un APK firmato con la stessa chiave.
- **Condividi.** CodeCLI compare nel menu Condividi delle foto. L'app chiede la sessione di destinazione, la apre e allega le foto senza inviarle.
- **Domande rimaste in sospeso.** Se la domanda arriva mentre la sessione è in uso, il telefono suona più tardi, se è ancora senza risposta.
