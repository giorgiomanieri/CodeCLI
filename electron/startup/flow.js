/**
 * Avvio lineare dell'app desktop: server -> interfaccia, oppure pagina di errore.
 * Nessuna dipendenza da electron: tutto è iniettato, così si testa con dei finti.
 */
const ERROR_LOG_LINES = 20;

/** Chiudere la finestra la nasconde (l'app resta nel tray); si chiude davvero solo uscendo. */
export function decideWindowClose({ quitRequested }) {
  return quitRequested ? 'close' : 'hide';
}

/**
 * Cosa fare quando si chiede la finestra (nuovo avvio dell'app, clic sull'icona nel tray).
 * Dopo un avvio nascosto ("Avvia con Windows") la finestra non esiste ancora: va creata.
 */
export function decideReveal(window) {
  if (!window || window.isDestroyed?.()) return 'create';
  return window.isVisible() ? 'focus' : 'show';
}

/**
 * Chiusa l'ultima finestra (per esempio quella dei log dopo un avvio nascosto) l'app resta
 * nel tray col server attivo; esce solo se l'uscita è stata chiesta.
 */
export function decideAllWindowsClosed({ quitRequested }) {
  return quitRequested ? 'quit' : 'stay';
}

/**
 * Uscendo si chiede "agenti al lavoro" ogni volta che il server è dell'app, anche se resta
 * acceso: uscire è comunque il punto in cui le sessioni si possono perdere.
 */
export function decideQuitAsksAboutAgents({ ownsServer }) {
  return Boolean(ownsServer);
}

function logAsyncError(error) {
  console.error('[Startup] errore:', error?.message || error);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {object} deps
 * @param {{ensureLocalServer(): Promise<string>, getStartupLogs(): string[]}} deps.localServer
 * @param {(url: string, options?: {reload?: boolean}) => Promise<void>|void} deps.showUrl
 * @param {(error: {message: string, logs: string[]}) => Promise<void>|void} deps.showError
 * @param {(handlers: {onState: Function}) => {start(): void}} deps.createSupervisor
 * @param {() => Promise<unknown>} [deps.prepareData] prima del server: finché non si è deciso chiede se
 *   importare i dati di CloudCLI (legacyImport.js). Un suo errore non ferma l'avvio.
 * @returns {Promise<{ok: boolean, supervisor?: object}>}
 */
export async function runStartup({ localServer, showUrl, showError, createSupervisor, prepareData }) {
  const fail = (message) => showError({
    message,
    logs: localServer.getStartupLogs().slice(-ERROR_LOG_LINES),
  });

  if (prepareData) {
    try {
      await prepareData();
    } catch (error) {
      console.error('[Startup] importazione dei dati di CloudCLI non riuscita:', errorMessage(error));
    }
  }

  let url;
  try {
    url = await localServer.ensureLocalServer();
  } catch (error) {
    await fail(errorMessage(error));
    return { ok: false };
  }

  await showUrl(url);

  const supervisor = createSupervisor({
    onState: (state) => {
      if (state.status === 'ok' && state.url) {
        void Promise.resolve(showUrl(state.url, { reload: true })).catch(logAsyncError);
      } else if (state.status === 'failed') {
        void Promise.resolve(fail('Il server non risponde e non è stato possibile riavviarlo.')).catch(logAsyncError);
      }
    },
  });
  supervisor.start();
  return { ok: true, supervisor };
}
