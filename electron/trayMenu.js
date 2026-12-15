import { t } from './i18n.js';

const STATUS_KEYS = {
  ok: 'statusOk',
  restarting: 'statusRestarting',
  down: 'statusDown',
  failed: 'statusFailed',
  slow: 'statusSlow',
};

/**
 * Ctrl+Q del menu applicazione: riduce l'app nel tray come la X della finestra, col server
 * acceso. Si esce solo da "Esci" dell'icona nel tray.
 */
export function buildAppHideMenuItem(appName, hide) {
  return { label: t('hideToTray', { app: appName }), accelerator: 'CmdOrCtrl+Q', click: () => hide() };
}

/**
 * Pure builder for the tray context menu.
 * state: { lanUrl, owned, serverStatus, openAtLogin, keepServerRunning }
 * actions: { open, openInBrowser, copyLanUrl, restartServer, showLogs,
 *            toggleOpenAtLogin, toggleKeepServerRunning, quit }
 */
export function buildTrayMenuTemplate(state, actions) {
  const statusLabel = t(STATUS_KEYS[state.serverStatus] || STATUS_KEYS.down);

  return [
    { label: state.owned ? statusLabel : t('startedByHand', { status: statusLabel }), enabled: false },
    { type: 'separator' },
    { label: t('open'), click: () => actions.open() },
    { label: t('openInBrowser'), click: () => actions.openInBrowser() },
    { label: t('copyLanAddress'), enabled: Boolean(state.lanUrl), click: () => actions.copyLanUrl() },
    { type: 'separator' },
    // Spento durante l'avvio o un riavvio: un secondo avvio lancerebbe un altro server.
    {
      label: t('restartServer'),
      enabled: Boolean(state.owned) && state.serverStatus !== 'restarting',
      click: () => actions.restartServer(),
    },
    { label: t('showLogs'), click: () => actions.showLogs() },
    { type: 'separator' },
    {
      label: t('openAtLogin'),
      type: 'checkbox',
      checked: Boolean(state.openAtLogin),
      click: () => actions.toggleOpenAtLogin(),
    },
    {
      label: t('keepServerRunning'),
      type: 'checkbox',
      checked: Boolean(state.keepServerRunning),
      click: () => actions.toggleKeepServerRunning(),
    },
    { type: 'separator' },
    { label: t('quit'), click: () => actions.quit() },
  ];
}
