# Code mode e modalità classica nella scheda "Utilizzo di Claude"

## Perché
La persona vuole sapere se il code mode di Claude Code le fa davvero risparmiare token. Oggi la scheda "Utilizzo di Claude" (plugin di terzi `claude-usage`, HandyS11) mostra limiti e cronologia, ma non distingue le due modalità.

## Obiettivi
- Un riquadro in cima alla scheda "Utilizzo di Claude", ultimi 30 giorni:
  - token totali in code mode e in modalità classica;
  - sotto il code mode: la stima di quanti token sarebbero serviti in modalità classica e la differenza in percentuale;
  - un grafico: due barre orizzontali sulla stessa scala, "Com'è stato" (token veri, divisi per tipo) e "In modalità classica (stima)" (gli stessi più un tratto "in più senza code mode").
- Funziona su PC e telefono (barre a tutta larghezza, numeri uno sotto l'altro su schermo stretto), tema chiaro e scuro.

## Non obiettivi
- Nessuna modifica al plugin di terzi (andrebbe persa al suo aggiornamento).
- Nessun confronto grafico tra code mode e classica: sono lavori diversi; la classica resta un numero a sé.
- Nessun costo in dollari.

## Anti-obiettivi
- Una stima presentata come misura: deve dire "stima" e spiegare come è calcolata.
- Rallentare la scheda o il server: la lettura delle trascrizioni non può rifarsi da zero ogni volta.

## Approcci considerati
1. **Riquadro di CodeCLI nella cornice della scheda (scelto).** CodeCLI disegna la cornice dei plugin: il riquadro sta sopra il plugin e sopravvive ai suoi aggiornamenti.
2. Modifica del plugin o proposta al suo autore: si perde all'aggiornamento, oppure i tempi dipendono da un'altra persona.
3. Stima dal confronto dei token per richiesta tra sessioni code mode e classiche: scartato, misurato sui dati reali dà il code mode più caro (2,9 M contro 1,8 M per richiesta) perché il code mode si usa per i lavori lunghi.

## Come si misura
- **Fonte:** le trascrizioni di Claude Code (`<config Claude>/projects/*/*.jsonl`, con i subagenti in `<sessione>/subagents/*.jsonl`, che contano per la loro sessione).
- **Periodo:** le risposte con data negli ultimi 30 giorni (30 × 24 ore).
- **Token:** per ogni risposta i quattro contatori di `usage` (input, output, letti dalla cache, scritti in cache); una risposta divisa su più righe con lo stesso `message.id` conta una volta, con l'ultima riga.
- **Modalità:** una sessione è in code mode se la sua trascrizione principale contiene almeno un `tool_use` di nome `REPL`; altrimenti è classica. Vale anche per le sessioni aperte nel terminale e per quelle vecchie.
- **Stima in classica:** per ogni chiamata `REPL` di una risposta, si contano le operazioni nel suo script (comandi `$`, `tools.*(`, letture `file(...).text/json/lines/slice`, `edit(`, `write(`, `searchTools(`, `describeTool(`). In modalità classica ognuna sarebbe un passaggio del modello, che rilegge il contesto: si aggiungono `(operazioni − 1) × (contesto di quella risposta + 200)` token, dove il contesto è input + letti dalla cache + scritti in cache della stessa risposta, contati come "letti dalla cache". Stima per eccesso (in classica Claude a volte fa più operazioni insieme): il testo lo dice. Sui dati reali, solo come esempio: 1,33 mld veri, ~3,9 mld stimati, −66%.
- **Doppioni:** una risposta conta una volta sola anche se compare in più file (sessioni riprese o duplicate, subagenti): si toglie per `message.id` su tutti i file insieme; la modalità è quella del primo file in cui compare.
- **Account:** gli account Claude di CodeCLI cambiano solo le credenziali nella stessa cartella di configurazione, quindi c'è una sola cartella `projects`: il riquadro conta tutto il lavoro fatto su questo PC, come la cronologia del plugin.
- **Differenza percentuale:** riguarda solo le sessioni in code mode; `(stima − veri) / stima`, mostrata come "−66%".

## Prestazioni
Il server tiene in memoria, per ogni file, il risultato per giorno, legato a percorso, dimensione e data di modifica: rilegge solo i file cambiati. I file non modificati negli ultimi 30 giorni si saltano. Una sola lettura alla volta: le richieste contemporanee aspettano la stessa.

## Interfaccia
- Riquadro "Code mode e modalità classica · ultimi 30 giorni", solo nella scheda del plugin di nome `claude-usage` (la scheda esiste solo con il plugin attivo), sopra il plugin.
- Due colonne (una sotto l'altra su schermo stretto): **Code mode** con il totale, "in classica: ~3,9 mld (stima)" e "−66%"; **Modalità classica** con il totale.
- Grafico (regole del metodo dataviz, colori di categoria 1–4 nell'ordine fisso, validati): barre ≤ 24 px, spazio di 2 px tra i tratti, angoli 4 px; il tratto "in più" grigio con tratteggio a 45°, per leggersi come ipotetico. Legenda sotto; al passaggio del mouse o al tocco ogni tratto mostra nome, numero e percentuale. Testo per lettori di schermo con gli stessi numeri.
- Numeri brevi nella lingua dell'interfaccia (`Intl.NumberFormat` compatto), esatti nel suggerimento.
- "stima" apre una frase che spiega il calcolo.
- Stati: caricamento (riquadro con scheletro), errore (una riga discreta, il plugin sotto resta usabile), nessuna sessione in code mode (numeri sì, grafico no, frase "Nessuna sessione in code mode negli ultimi 30 giorni").
- Si carica all'apertura della scheda.
- Testi in it, en, fr, es, de.

## Lasciato a chi costruisce
Nomi di file e funzioni; disposizione esatta; quale API del server (sotto `/api`, protetta dal login).
