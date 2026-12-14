# Pannello "Domande a parte" (/btw) con fili continuabili

Stato: approvato dall'utente il 14/12 in conversazione (pannello laterale; "poter continuare a scrivere su ogni domanda"; /btw in vista affiancata al pannello e non al terminale).

## Intento
L'utente vuole accanto alla chat una seconda chat laterale con le domande `/btw` aperte della sessione, per chiedere cose a parte senza disturbare il lavoro principale (anche quando quello gira nel terminale con Code Mode), e poter continuare a scrivere in ogni domanda.

## Come funziona oggi (verificato)
- `/btw <domanda>` nel compositore chiama `askSideQuestionAndClear` (`useChatComposerState.ts` ~r. 1332-1344); in vista affiancata invece va al terminale (test `composerTerminalMode.test.ts` "/btw goes to the terminal").
- Il server risponde con `askClaudeSideQuestion` (`claude-side-question.provider.ts`): copia della sessione con `resume` + `forkSession: true`, `persistSession: false`, `maxTurns: 4`; stato in memoria (`side-questions.store.ts`); eventi `side_question` al client (`sideQuestionStore.applyEvent`).
- Le domande compaiono come righe nella trascrizione principale (`MessageComponent.tsx`, ramo `message.sideQuestion`) con il pulsante per chiuderle.

## Design
1. **Pannello a destra della chat** (`SideQuestionsPanel`): elenco dei fili aperti della sessione, i più recenti in alto. Ogni filo ha intestazione con la prima domanda, ⏳ mentre una risposta è in corso, ✕ per chiuderlo, e si apre e si chiude. Dentro: domande e risposte in ordine (Markdown come la chat) e un piccolo compositore per continuare.
2. **Apertura**: il pannello si apre da solo a ogni nuova `/btw`; un pulsante nell'intestazione dell'area di lavoro lo mostra o nasconde, con il numero dei fili aperti. Larghezza ridimensionabile; stato aperto e larghezza in preferenza.
3. **Trascrizione principale pulita**: le righe `sideQuestion` non compaiono più nel flusso della chat quando il pannello esiste (desktop). Su mobile resta il comportamento di oggi.
4. **Fili**: un filo ha un `threadId` (quello della prima domanda). Una domanda successiva manda `chat.side_question` con `threadId` e il server costruisce il testo della copia con le domande e risposte precedenti del filo prima della domanda nuova (stesso fork dalla sessione principale). Il server tiene i turni del filo nello store in memoria; dopo un riavvio del server i fili vecchi non si possono continuare (il compositore del filo lo dice).
5. **Vista affiancata**: `/btw` va al pannello anche lì, mai al terminale; gli altri comandi con lo slash continuano ad andare al terminale.
6. Chiudere un filo usa il `dismiss` di oggi su tutte le sue domande.

## Non-obiettivi
- Salvare i fili su disco.
- Fili per Codex, Cursor, OpenCode oltre a quanto il server supporta già oggi per `/btw`.

## Anti-obiettivi
- Una domanda a parte non deve mai scrivere nella sessione principale né nel terminale.

## Approcci
- (scelto) Contesto del filo rimandato a ogni domanda sopra una copia nuova della sessione: nessuno stato in più su disco, risponde sempre con la sessione aggiornata.
- Scartato: tenere viva la copia (`persistSession: true`) e riprenderla: lascia trascrizioni in più su disco e in barra laterale.
