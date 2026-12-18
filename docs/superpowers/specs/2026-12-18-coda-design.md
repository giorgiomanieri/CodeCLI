# La coda dei lavori in ogni progetto

## Perché
La persona fa lavorare più sessioni di Claude sullo stesso progetto e vuole vedere, dal PC e senza lasciare la chat, che cosa fa ciascuna, che cosa ha in coda e che cosa aspetta una sua scelta. Vuole anche fermare o far riprendere un singolo compito con un tasto. Oggi questo esiste solo in Pianeta, con la mod `coda` nel terminale e regole scritte nel `CLAUDE.md` di quel progetto.

## Obiettivi
- La coda diventa una struttura di CodeCLI valida per tutti i progetti: ogni sessione di Claude avviata da CodeCLI tiene aggiornata la propria parte.
- Nella chat, da PC, un pulsante "Coda" apre un pannello laterale stretto, non invasivo, che si richiude: tutte le sessioni del progetto con i compiti in corso, in coda e in pausa, e in cima ciò che aspetta la persona.
- Accanto a ogni compito un tasto pausa (per quelli in corso o in coda) o riprendi (per quelli in pausa): la richiesta arriva alla sessione che possiede il compito.
- Pianeta passa alla struttura nuova [D utente 18/12]; la mod `coda` del terminale resta e legge i file nuovi.

## Non obiettivi
- Niente sul telefono: il pulsante e il pannello compaiono solo su schermo da PC.
- Nessun ordine fra sessioni deciso da CodeCLI: l'ordine lo tiene chi coordina (in Pianeta, Regia).
- Le sessioni avviate fuori da CodeCLI non ricevono le regole.

## Anti-obiettivi
- Un pannello che copre la chat o ne ruba lo spazio quando è chiuso.
- Un tasto che ferma la sessione intera: pausa e riprendi riguardano un compito.
- Una sessione che scrive la parte di un'altra.

## Approcci considerati
1. **Le sessioni scrivono la coda, con regole date da CodeCLI (scelto dall'utente).** Flessibile; costa qualche token per messaggio; la coda è giusta quanto Claude la tiene aggiornata.
2. CodeCLI costruisce la coda da solo dall'elenco dei compiti e dallo stato delle sessioni: gratuito e sempre aggiornato, ma senza ordine né scelte del coordinatore. Scartato dall'utente.
3. Ibrido (file dove c'è, automatico dove manca). Scartato dall'utente.

Per Pianeta: (1) passa alla struttura nuova [scelto]; (2) resta com'è e CodeCLI legge i suoi file, senza tasti affidabili perché i compiti non hanno identificativo.

## Struttura
- Cartella `.codecli/coda/` nella radice del progetto, con dentro un `.gitignore` che contiene `*`: la coda non finisce nei commit. CodeCLI crea cartella e `.gitignore` al primo avvio di una sessione nel progetto.
- Un file per sessione: `.codecli/coda/<id della sessione CodeCLI>.json`. Solo quella sessione lo scrive.
  ```json
  { "nome": "Clima", "aggiornata": "18/12 00:39",
    "compiti": [ { "id": "c1", "testo": "Neve che si scioglie", "stato": "inCorso" },
                 { "id": "c2", "testo": "Pioggia sul ghiaccio", "stato": "inCoda" },
                 { "id": "c3", "testo": "Vento in quota", "stato": "inPausa" } ],
    "attesa": [ "Scegliere: due versioni del vento" ] }
  ```
  `stato` è `inCorso`, `inCoda` o `inPausa`; `id` è breve e resta lo stesso per tutta la vita del compito; `attesa` sono le cose che aspettano la persona; `aggiornata` si legge dall'orologio.
- Un file del progetto, facoltativo: `.codecli/coda/progetto.json`, `{ "aggiornata", "utente": [...], "domani": { "<nome>": [...] } }`, scritto solo dalla sessione che la persona ha incaricato di coordinare (in Pianeta, Regia).

## Regole date alle sessioni
CodeCLI aggiunge alle istruzioni di ogni sessione di Claude che avvia, chat e terminale, un paragrafo breve: il percorso del proprio file e del file del progetto, il formato, quando aggiornare (all'inizio e alla fine di ogni pezzo di lavoro, quando la coda cambia, prima di un commit), di non scrivere mai il file di un'altra sessione, e che cosa fare con i messaggi di pausa e ripresa. Il paragrafo contiene l'id e il nome della sessione, quindi è diverso per ogni sessione.

## Pausa e ripresa
- Pausa: la sessione riceve un messaggio "Metti in pausa il compito c2 «Pioggia sul ghiaccio»". Lo ferma al primo punto sicuro (nessun lavoro lasciato a metà che rompa il progetto), lo segna `inPausa` e continua con il resto.
- Riprendi: "Riprendi il compito c3 «Vento in quota»": lo rimette in coda o in corso secondo il suo ordine, e lo segna così.
- Recapito: se la sessione sta lavorando, il messaggio entra nel turno in corso, come un messaggio scritto a metà turno; se è ferma, la fa ripartire con quel messaggio; se è spenta, la riaccende con quel messaggio (come già fa CodeCLI quando una sessione ne avvia un'altra).
- Il tasto mostra "inviato" finché il file della sessione non cambia lo stato del compito.

## Pannello
- Pulsante "Coda" nella barra della chat, solo su PC, con un numero quando qualcosa aspetta la persona.
- Pannello a destra, largo circa 320 px, che stringe la chat invece di coprirla; si chiude con lo stesso pulsante o con ✕; resta aperto o chiuso come l'ha lasciato la persona.
- Contenuto: "Aspetta te" (voci `attesa` di tutte le sessioni e `utente` del file del progetto) in cima; poi una scheda per sessione: nome (toccandolo si apre la sessione), ora di aggiornamento, compiti in corso (▶), in coda (numerati), in pausa (⏸, in grigio), oppure "libera"; infine "Lista d'attesa" (`domani`), chiusa all'inizio.
- Si aggiorna da solo quando i file cambiano.
- Una sessione senza file non compare; un file rotto mostra una riga d'errore sotto il nome della sessione.

## Pianeta
- Si tolgono dal suo `CLAUDE.md` le regole del pannello della coda (file `catture/coda.json` e `catture/coda/`, liste di id), lasciando che Regia tenga l'ordine, i compiti e le liste `utente` e `domani` nel file del progetto nuovo.
- Il contenuto attuale passa ai file nuovi: le voci di Regia in `progetto.json`; quelle delle sessioni nei loro file al loro prossimo aggiornamento.
- La mod `coda` legge `.codecli/coda/` e mostra tutte le sessioni.
- `catture/coda.json` e `catture/coda/` restano dove sono come archivio.

## Lasciato a chi costruisce
Nomi di file e funzioni, API del server e modo di avvisare il pannello dei cambiamenti, disposizione esatta.
