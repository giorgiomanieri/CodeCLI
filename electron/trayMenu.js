const STATUS_LABELS = {
  ok: 'Server: attivo',
  restarting: 'Server: riavvio…',
  down: 'Server: non risponde',
  failed: 'Server: errore',
  slow: 'Server: occupato, in attesa…',
};

/**
 * "Esci" del menu applicazione: passa da quit (la stessa conferma del tray, "agenti al
 * lavoro"), mai da role 'quit', che chiuderebbe l'app senza chiedere.
 */
export function buildAppQuitMenuItem(appName, quit) {
  return { label: `Esci da ${appName}`, accelerator: 'CmdOrCtrl+Q', click: () => quit() };
}

/**
 * Pure builder for the tray context menu.
 * state: { lanUrl, owned, serverStatus, openAtLogin, keepServerRunning }
 * actions: { open, openInBrowser, copyLanUrl, restartServer, showLogs,
 *            toggleOpenAtLogin, toggleKeepServerRunning, quit }
 */
export function buildTrayMenuTemplate(state, actions) {
  const statusLabel = STATUS_LABELS[state.serverStatus] || STATUS_LABELS.down;

  return [
    { label: state.owned ? statusLabel : `${statusLabel} (avviato a mano)`, enabled: false },
    { type: 'separator' },
    { label: 'Apri', click: () => actions.open() },
    { label: 'Apri nel browser', click: () => actions.openInBrowser() },
    { label: 'Copia indirizzo LAN', enabled: Boolean(state.lanUrl), click: () => actions.copyLanUrl() },
    { type: 'separator' },
    // Spento durante l'avvio o un riavvio: un secondo avvio lancerebbe un altro server.
    {
      label: 'Riavvia server',
      enabled: Boolean(state.owned) && state.serverStatus !== 'restarting',
      click: () => actions.restartServer(),
    },
    { label: 'Mostra log', click: () => actions.showLogs() },
    { type: 'separator' },
    {
      label: 'Avvia con Windows',
      type: 'checkbox',
      checked: Boolean(state.openAtLogin),
      click: () => actions.toggleOpenAtLogin(),
    },
    {
      label: "Lascia acceso il server all'uscita",
      type: 'checkbox',
      checked: Boolean(state.keepServerRunning),
      click: () => actions.toggleKeepServerRunning(),
    },
    { type: 'separator' },
    { label: 'Esci', click: () => actions.quit() },
  ];
}
