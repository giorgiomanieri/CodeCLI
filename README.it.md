<div align="center">
 <img src="public/logo.svg" alt="CodeCLI" width="64" height="64">
 <h1>CodeCLI</h1>
 <p>Chat e terminale di <a href="https://docs.anthropic.com/en/docs/claude-code">Claude Code</a> in locale, con un'interfaccia pensata per la sua <b>Code Mode</b> sperimentale: app desktop per Windows, app Android che raggiunge il PC da ovunque attraverso il tuo dominio Cloudflare, interfaccia web per gli altri dispositivi della rete.</p>
</div>

> [English](README.md) · **Italiano**

![CodeCLI: progetti e sessioni a sinistra, sessioni aperte come schede e una chat con il suo sfondo, dove si risponde alla domanda di Claude con un pulsante](docs/screenshots/codecli.png)

> Versione modificata di CloudCLI UI (https://github.com/siteboon/claudecodeui), licenza AGPL-3.0-or-later con i termini aggiuntivi della Sezione 7 (vedi [LICENSE](LICENSE)). CodeCLI è un progetto indipendente: non è il progetto originale e non è affiliato a Siteboon.

## Che cos'è

CodeCLI mette un'interfaccia sopra Claude Code installato sul tuo PC. Ogni messaggio della chat passa dal `claude` interattivo in un terminale (PTY): le sessioni, le impostazioni, i server MCP e i permessi sono gli stessi di Claude Code (`~/.claude`). Funziona solo in locale, senza account cloud.

| Sul PC, tema chiaro | Sul telefono |
|---|---|
| <img src="docs/screenshots/light.png" alt="Tema chiaro: una sessione con l'anteprima di un'immagine creata da Claude, la domanda con i pulsanti Sì e No e, in basso a sinistra, la ricerca degli aggiornamenti" width="640"> | <img src="docs/screenshots/phone.png" alt="La stessa chat sul telefono, con la domanda di Claude a cui si risponde con un pulsante" width="184"> |

Il percorso di un'immagine scritto nella chat apre la sua anteprima:

![Anteprima di un'immagine citata nella chat, con zoom, copia e collegamento per mostrarla in Esplora file](docs/screenshots/image-preview.png)

## Pensata per la Code Mode

La Code Mode è una funzione sperimentale di Claude Code: invece di chiamare gli strumenti uno alla volta e leggere ogni risultato, Claude scrive piccoli programmi JavaScript che li chiamano. Uno script può eseguire comandi in parallelo, usare un risultato nel passo successivo e restituire a Claude solo la parte che deve leggere. È adatta ai lavori con molti passaggi collegati: modifiche ripetute su tanti file, ricerche da filtrare, comandi indipendenti.

**Quanto fa risparmiare?** Anthropic non pubblica una stima per la Code Mode di Claude Code ([documentazione](https://code.claude.com/docs/en/code-mode)). I suoi numeri riguardano la stessa tecnica in altri contesti:

| Caso misurato da Anthropic | Token | Tempo |
|---|---|---|
| [Chiamate da codice nell'API di Claude](https://www.anthropic.com/engineering/advanced-tool-use), ricerche complesse | da 43.588 a 27.297 in media (−37%) | Nessuna percentuale: uno script con 20 o più chiamate evita almeno 19 passaggi dal modello |
| [Esecuzione di codice con MCP](https://www.anthropic.com/engineering/code-execution-with-mcp), un esempio | da 150.000 a 2.000 (−98,7%) | Indicato come lo stesso risparmio, per quell'esempio |

Sui compiti brevi il risparmio può essere nullo o negativo.

L'interfaccia di CodeCLI è pensata per sfruttare la Code Mode:

- si sceglie prima di avviare una sessione; un interruttore nella barra di scrittura la spegne per quella sessione dal messaggio successivo, mantenendo la conversazione. Claude Code non può accenderla in una sessione iniziata senza;
- la chat mostra l'operazione in corso e che cosa eseguono gli script.

**Che cosa si perde con la Code Mode accesa:** in quella sessione non sono disponibili il computer use e l'estensione Claude in Chrome. Per le sessioni che ne hanno bisogno, spegni la Code Mode.

Essendo sperimentale, può cambiare o sparire con un aggiornamento di Claude Code, e non sempre costa meno. Tutto il resto di CodeCLI funziona anche con la Code Mode spenta.

## Nella chat

- Scegliendo un modello Codex dal menu dei modelli la sessione passa a Codex, e torna a Claude allo stesso modo: l'agente attuale scrive un passaggio di consegne, il contesto viene svuotato e il passaggio viene messo davanti al tuo primo messaggio al nuovo agente. Se il primo agente ha finito i token, CodeCLI lo dice e il nuovo agente legge la trascrizione.
- Un percorso scritto nella chat, anche della cartella utente o di sistema, apre la sua cartella con il file selezionato.
- Gli elenchi continuano mentre scrivi: andando a capo dopo una voce "- " o "1." parte la successiva; andando a capo su una voce vuota l'elenco finisce.

## Requisiti

- Windows 11 (piattaforma principale); macOS e Linux funzionano per la parte web.
- [Node.js](https://nodejs.org/) 22 o più recente, con npm.
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) installato e configurato. CodeCLI lo cerca nel PATH e nelle cartelle in cui lo mettono i suoi programmi di installazione; non ne contiene una copia.
- Facoltativo: Codex, dalla riga di comando o dall'app desktop.
- git, per scaricare e aggiornare il progetto.

## Installazione

```bash
git clone <indirizzo del repository> CodeCLI
cd CodeCLI
npm ci
npm run build
```

## Avvio

- **App desktop:** `npm run desktop`. L'app avvia il server, resta nel tray e può partire con Windows.
- **CodeCLI.exe:** `npm run desktop:exe` crea `release/desktop/CodeCLI-Setup-<versione>.exe`, che installa CodeCLI completo per l'utente, con le icone sul desktop e nel menu Start. Funziona su qualsiasi PC Windows con Claude Code installato e usa la configurazione di Claude di chi lo avvia. L'exe non è firmato: al primo avvio Windows può mostrare un avviso. L'exe già pronto e l'app Android, `CodeCLI-Android.apk`, sono nell'[ultima versione pubblicata](https://github.com/giorgiomanieri/CodeCLI/releases/latest).
- **Solo server:** `npm start` (compila e avvia), poi apri `http://localhost:3011`.

La porta predefinita è **3011** e si cambia con `SERVER_PORT` (per esempio nel file `.env`, vedi `.env.example`).

## Uso dalla LAN

Il server ascolta su tutte le interfacce: dal telefono o da un altro PC della stessa rete apri `http://<ip-del-pc>:3011`. Al primo accesso si crea l'utente; dopo serve il login.

## Uso fuori casa

**Impostazioni › Fuori casa** prepara uno di due modi. Per entrambi il PC deve essere acceso, non sospeso, e con CodeCLI in funzione.

- **Tailscale:** una rete privata fra i tuoi dispositivi, da usare con il browser del telefono.
- **Cloudflare e l'app Android:** per chiunque abbia un dominio su Cloudflare, anche con il piano gratuito. CodeCLI installa il programma di collegamento di Cloudflare (su macOS e Linux lo installi tu), tu accedi a Cloudflare nel browser e scegli un indirizzo del tuo dominio, e CodeCLI crea il tunnel. Non si apre nessuna porta del router e i tunnel che hai già non vengono toccati.

Con Cloudflare premi **Collega un telefono**: il primo codice scarica l'app Android (Android 8 o più recente), il secondo la collega. Da quel momento l'app apre CodeCLI da sola, senza password, finché non scolleghi il telefono dal PC. Ti avvisa quando Claude ti chiede qualcosa, anche se è chiusa, attraverso i servizi Google Play e con notifiche cifrate per quel telefono, e può chiederti l'impronta o il codice del telefono. La graffetta scatta anche foto e il microfono accanto usa la dettatura del telefono. Dalla galleria, **Condividi → CodeCLI** chiede a quale sessione vanno le foto e le allega lì, pronte da inviare. Quando una versione pubblicata contiene un'app più recente, è l'app a proporre l'aggiornamento.

- **CodeCLI risponde solo ai telefoni collegati.** Tutti gli altri, browser compresi, a quell'indirizzo trovano una pagina vuota.
- **Telefono perso:** apri la stessa pagina sul PC e premi **Scollega** accanto al suo nome. Resta fuori all'istante.
- **File grandi:** il piano gratuito di Cloudflare accetta fino a [100 MB](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/) per ogni invio.
- **Gli aggiornamenti dell'app** si installano a mano: CodeCLI avvisa quando l'app è troppo vecchia.

Per compilare l'app dai sorgenti servono l'SDK di Android e il JDK 17: `cd android`, poi `./gradlew assembleDebug`.

## Dati

Tutto sta in `~/.codecli`: database con login e impostazioni (`auth.db`), allegati della chat, descrittore degli hook di Claude Code, log del server dell'app desktop. Le variabili d'ambiente usano il prefisso `CODECLI_`; i vecchi nomi `CLOUDCLI_*` sono letti come ripiego.

## Importare da CloudCLI

CodeCLI convive con CloudCLI sullo stesso PC: porta diversa (CloudCLI usa la 3001), cartella dati diversa (`~/.cloudcli`) e hook propri in `~/.claude/settings.json` (marcatore `codecli-claude-hook`, quelli di CloudCLI non vengono toccati).

Se trova `~/.cloudcli`, l'app desktop chiede se importare login e impostazioni finché non si importa o si rifiuta (la scelta resta in `~/.codecli/legacy-import.json`; un'importazione fallita si ripropone al prossimo avvio): il database e gli allegati vengono copiati (mai spostati) in `~/.codecli` e CloudCLI continua a funzionare con i suoi dati. Le preferenze del browser (tema, caratteri) vanno reimpostate perché l'indirizzo è cambiato. Avviando solo il server con `npm start`, il log spiega come copiare a mano `~/.cloudcli/auth.db` in `~/.codecli/auth.db`.

## Aggiornamenti

L'app installata su Windows cerca una nuova [versione](https://github.com/giorgiomanieri/CodeCLI/releases) a ogni avvio e ogni poche ore mentre è aperta, e chiede conferma prima di scaricarla e installarla. **Cerca aggiornamenti**, in basso a sinistra nella barra laterale o nel menu dell'icona vicino all'orologio, fa lo stesso in qualsiasi momento.

Per una copia compilata dai sorgenti, nella cartella del progetto:

```bash
git pull
npm ci
npm run build
```

## Licenza

GNU Affero General Public License v3.0 o successiva (AGPL-3.0-or-later): vedi [LICENSE](LICENSE) per il testo completo, compresi i termini aggiuntivi della Sezione 7.
