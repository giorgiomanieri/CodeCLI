import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { AppUpdater } from './appUpdater.js';
import { confirmIfAgentsBusy, fetchBusyAgentCount } from './agentsBusy.js';
import { DuplicateServerCleaner } from './duplicateServers.js';
import { DesktopWindowManager } from './desktopWindow.js';
import { getLanguage, loadLanguage, saveLanguage, t } from './i18n.js';
import { DesktopNotificationsController } from './desktopNotifications.js';
import { getNodeRuntime, LocalServerController } from './localServer.js';
import { ServerSupervisor } from './serverSupervisor.js';
import { APP_NAME, APP_USER_MODEL_ID, appDataDir, legacyAppDataDir } from './appIdentity.js';
import { bringToFront, checkUpdateThenStart, decideAllWindowsClosed, decideQuitAsksAboutAgents, decideReveal, decideWindowClose, runStartup } from './startup/flow.js';
import { backupSqliteDatabase, countSqliteUsers, findLegacyLoginItems, offerLegacyImport } from './startup/legacyImport.js';
import { createStartupBridge, isLocalAppSender } from './startup/startupBridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

let activeTarget = { kind: 'local', name: APP_NAME, url: null };
let desktopWindow = null;
let localServer = null;
let desktopNotifications = null;
let isQuitting = false;
let quitRequested = false;
let supervisor = null;
// The app stays open for days: a release published meanwhile is noticed too.
const UPDATE_CHECK_INTERVAL_MS = 3 * 60 * 60 * 1000;
let updater = null;
let startupError = null;
let startupInProgress = false;
// Stato mostrato nel tray: parte da 'restarting' finché il server non è pronto.
let serverStatus = 'restarting';
const HEALTH_TIMEOUT_MS = 2000;
const startHidden = process.argv.includes('--hidden');

// The project folder: this file sits in <root>/electron, whether it runs from the
// checkout (npm run desktop, CodeCLI.exe launcher) or from a full package.
function getAppRoot() {
  return path.resolve(__dirname, '..');
}

function getPreloadPath() {
  return path.join(__dirname, 'preload.cjs');
}

function getWindowIconPath() {
  if (process.platform === 'darwin') {
    return path.join(getAppRoot(), 'electron', 'assets', 'logo-macos.png');
  }
  return path.join(getAppRoot(), 'public', 'logo-512.png');
}

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'desktop-settings.json');
}

function getLanguagePath() {
  return path.join(app.getPath('userData'), 'desktop-language.json');
}

function getDesktopNotificationsSettingsPath() {
  return path.join(app.getPath('userData'), 'desktop-notifications-settings.json');
}

function getLocalState() {
  return {
    desktopSettings: localServer.getSettings(),
    localServerRunning: Boolean(localServer.getLocalServerUrl()),
    localWebUrl: localServer.getLocalServerUrl(),
    shareableWebUrl: localServer.getShareableWebUrl(),
  };
}

const LOGIN_ITEM_ARGS = ['--hidden'];

function getOpenAtLogin() {
  return app.getLoginItemSettings({ args: LOGIN_ITEM_ARGS }).openAtLogin;
}

function getTrayState() {
  const hasLanAddress = Boolean(localServer.getLanAddress());
  return {
    lanUrl: hasLanAddress ? localServer.getShareableWebUrl() : null,
    owned: localServer.isOwnedServer(),
    serverStatus,
    openAtLogin: getOpenAtLogin(),
    keepServerRunning: Boolean(localServer.getSettings().keepLocalServerRunning),
    update: updater?.getState() || null,
  };
}

function guarded(titleKey, action) {
  return () => void Promise.resolve().then(action).catch((error) => showError(t(titleKey), error));
}

const checkUpdates = guarded('updateFailed', () => updater?.checkNow());

function setServerStatus(status) {
  serverStatus = status;
  desktopWindow?.buildTrayMenu();
  syncDesktopState();
}

function getStartupErrorPath() {
  return path.join(__dirname, 'startup', 'error.html');
}

async function checkServerHealth() {
  const baseUrl = localServer.getHealthCheckUrl();
  if (!baseUrl) return false;
  try {
    const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
    return response.ok;
  } catch {
    return false;
  }
}

function createServerSupervisor({ onState }) {
  supervisor = new ServerSupervisor({
    checkHealth: checkServerHealth,
    restart: () => localServer.restartOwnedServer(),
    canRestart: () => localServer.isOwnedServer(),
    isProcessAlive: () => localServer.isServerProcessAlive(),
    canConnect: () => localServer.canConnectToServerPort(),
    onState: (state) => {
      setServerStatus(state.status);
      onState(state);
    },
  });
  return supervisor;
}

async function showStartupUrl(url, { reload = false } = {}) {
  startupError = null;
  if (!desktopWindow?.getMainWindow()) return;
  await desktopWindow.showTarget({ kind: 'local', name: 'Local CodeCLI', url, forceLoad: reload });
}

async function showStartupError(error) {
  startupError = error;
  setServerStatus('failed');
  if (!desktopWindow?.getMainWindow()) return;
  await desktopWindow.showErrorPage(getStartupErrorPath());
}

async function startServer() {
  if (startupInProgress) return;
  startupInProgress = true;
  try {
    await runServerStartup();
  } finally {
    startupInProgress = false;
  }
}

async function runServerStartup() {
  supervisor?.stop();
  supervisor = null;
  startupError = null;
  setServerStatus('restarting');
  if (desktopWindow?.getMainWindow()) {
    await desktopWindow.showLocalStartupTarget(localServer.getPendingTarget(), localServer.getStartupLogs());
  }
  const { ok } = await runStartup({
    localServer,
    showUrl: showStartupUrl,
    showError: showStartupError,
    createSupervisor: createServerSupervisor,
    prepareData: offerCloudCliImport,
  });
  if (ok) {
    setServerStatus('ok');
    void desktopNotifications?.sync().catch((error) => console.error('[DesktopNotifications] sync failed:', error?.message || error));
  }
}

/**
 * Con CloudCLI sul PC si chiede se portare login e impostazioni (copia), finché non si
 * importa o si rifiuta. Se la copia fallisce lo si dice, e la domanda torna al prossimo avvio.
 */
async function offerCloudCliImport() {
  const parent = () => desktopWindow?.getMainWindow() || undefined;
  let result;
  try {
    result = await offerLegacyImport({
      dataDir: appDataDir(),
      legacyDir: legacyAppDataDir(),
      backupDatabase: (source, target) => backupSqliteDatabase(source, target, getNodeRuntime(app.isPackaged)),
      countUsers: (file) => countSqliteUsers(file, getNodeRuntime(app.isPackaged)),
      // Il server può essere acceso (resta attivo uscendo, o un riavvio da "Riprova").
      stopServer: () => localServer.stopServerForDataImport(),
      ask: async () => {
        const { response } = await dialog.showMessageBox(parent(), {
          type: 'question',
          buttons: [t('import'), t('doNotImport')],
          defaultId: 0,
          cancelId: 1,
          title: APP_NAME,
          message: t('importQuestion'),
          detail: t('importDetail', { from: legacyAppDataDir(), to: appDataDir() }),
        });
        return response === 0;
      },
    });
  } catch (error) {
    await showError(t('importFailed'), error);
    return;
  }
  if (result === 'imported') {
    await dialog.showMessageBox(parent(), {
      type: 'info',
      title: APP_NAME,
      message: t('importDone'),
    });
  }
}

/**
 * "Avvia con Windows" registrato quando l'app si chiamava ancora ai.cloudcli.desktop:
 * la voce si toglie solo se avvia questo eseguibile (quella di CloudCLI resta sua)
 * e, se era attiva, si riattiva col nome nuovo.
 */
function migrateLegacyLoginItem() {
  if (process.platform !== 'win32') return;
  const { launchItems } = app.getLoginItemSettings({ args: LOGIN_ITEM_ARGS });
  const legacy = findLegacyLoginItems(launchItems, process.execPath);
  for (const item of legacy) {
    app.setLoginItemSettings({ openAtLogin: false, name: item.name, path: item.path, args: item.args });
  }
  if (legacy.some((item) => item.enabled) && !getOpenAtLogin()) {
    app.setLoginItemSettings({ openAtLogin: true, args: LOGIN_ITEM_ARGS });
  }
}

async function retryStartup() {
  if (localServer.isOwnedServer() && localServer.getLocalServerUrl() && serverStatus === 'failed') {
    // Il server in uso è morto: lo si riavvia invece di riusare l'URL in cache.
    try {
      await localServer.restartOwnedServer();
    } catch {
      // Se il riavvio fallisce, runStartup mostra di nuovo l'errore con i log.
    }
  }
  await startServer();
}

/**
 * Chiudere il proprio server chiude anche i terminali: con agenti al lavoro
 * si chiede prima. `endsServer` falso (nessun server proprio) non chiede nulla.
 * Uscendo si chiede anche col server lasciato acceso (decideQuitAsksAboutAgents).
 */
function confirmEndOfServer(endsServer) {
  return confirmIfAgentsBusy({
    endsServer,
    // Before the start (an update installed at once) this is the server a previous run left on.
    countBusy: async () => fetchBusyAgentCount(await localServer.getRunningServerUrl()),
    ask: async (message) => {
      const { response } = await dialog.showMessageBox(desktopWindow?.getMainWindow() || undefined, {
        type: 'warning',
        buttons: [t('closeAnyway'), t('cancel')],
        defaultId: 1,
        cancelId: 1,
        title: APP_NAME,
        message,
      });
      return response === 0;
    },
  });
}

async function quitApp() {
  const asks = decideQuitAsksAboutAgents({
    ownsServer: Boolean(localServer?.hasOwnedServer()),
    keepServerRunning: Boolean(localServer?.getSettings().keepLocalServerRunning),
  });
  if (await confirmEndOfServer(asks)) app.quit();
}

/** Only the app installed with its own files (prepare-desktop-launcher.js --bundled): a checkout is updated with git. */
function createUpdater() {
  if (process.platform !== 'win32' || getAppRoot() !== path.join(process.resourcesPath, 'codecli')) return null;
  return new AppUpdater({
    currentVersion: app.getVersion(),
    directory: path.join(app.getPath('userData'), 'updates'),
    settingsPath: path.join(app.getPath('userData'), 'desktop-updates.json'),
    ask: async ({ message, detail, buttons }) => {
      const { response } = await dialog.showMessageBox(desktopWindow?.getMainWindow() || undefined, {
        type: 'info',
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1,
        noLink: true,
        title: APP_NAME,
        message,
        detail,
      });
      return response;
    },
    isWindowVisible: () => Boolean(desktopWindow?.getMainWindow()?.isVisible()),
    // The installer stops the server even when it is set to outlive the app.
    confirmClosing: () => confirmEndOfServer(true),
    quit: () => app.quit(),
    onChange: () => {
      desktopWindow?.buildTrayMenu();
      const contents = desktopWindow?.getMainWindow()?.webContents;
      if (contents && !contents.isDestroyed()) contents.send('codecli-desktop:update-changed', updater?.getState() || null);
    },
    onProgress: (progress) => desktopWindow?.getMainWindow()?.setProgressBar(progress),
  });
}

async function restartServer() {
  // Durante l'avvio (o un altro riavvio) non si fa nulla: si avrebbero due server.
  if (supervisor?.busy || localServer.isStarting() || startupInProgress) return;
  if (!(await confirmEndOfServer(Boolean(localServer.hasOwnedServer())))) return;
  if (supervisor?.busy || localServer.isStarting() || startupInProgress) return;
  supervisor?.stop();
  setServerStatus('restarting');
  try {
    const url = await localServer.restartOwnedServer();
    if (supervisor) {
      supervisor.resetFailures();
      await showStartupUrl(url, { reload: true });
      setServerStatus('ok');
    } else {
      // L'avvio era fallito: ora che il server è su, lo si mette sotto supervisione.
      await startServer();
    }
  } catch (error) {
    setServerStatus('failed');
    throw error;
  } finally {
    supervisor?.start();
  }
}

function showLogs() {
  const logs = localServer.getStartupLogs();
  desktopWindow.showLogsWindow(logs.length ? logs.join('\n') : t('noLogs'));
}

function setOpenAtLogin(openAtLogin) {
  app.setLoginItemSettings({ openAtLogin, args: LOGIN_ITEM_ARGS });
  desktopWindow.buildTrayMenu();
}

function toggleOpenAtLogin() {
  setOpenAtLogin(!getOpenAtLogin());
}

async function showMainWindow() {
  if (!desktopWindow.getMainWindow()) {
    await desktopWindow.createWindow();
  }
  bringToFront(desktopWindow.getMainWindow());
  void updater?.offerWhenVisible().catch((error) => showError(t('updateFailed'), error));
}

function getDesktopState() {
  const localState = getLocalState();
  return {
    activeTarget,
    desktopSettings: localState.desktopSettings,
    localWebUrl: localState.localWebUrl,
    shareableWebUrl: localState.shareableWebUrl,
    localServerRunning: localState.localServerRunning,
    localStartupLogs: localServer.getStartupLogs(),
    desktopNotifications: desktopNotifications?.getState() || { enabled: false, supported: false, connectedCount: 0, targetCount: 0 },
  };
}

async function openExternalUrl(url) {
  await shell.openExternal(url);
}

async function showError(title, error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`${title}: ${message}`);
  await dialog.showMessageBox(desktopWindow?.getMainWindow() || undefined, {
    type: 'error',
    title,
    message: title,
    detail: message,
  });
}

function syncDesktopState() {
  if (!desktopWindow) return;
  desktopWindow.buildAppMenu();
  desktopWindow.emitDesktopState();
}

function setActiveTarget(target) {
  activeTarget = target;
}

function getDiagnosticsText() {
  const localState = getLocalState();
  return JSON.stringify({
    app: APP_NAME,
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    appPath: getAppRoot(),
    userDataPath: app.getPath('userData'),
    activeTarget,
    localServerUrl: localState.localWebUrl,
    localServerPort: localServer.localServerPort,
    localWebUrl: localState.localWebUrl,
    shareableWebUrl: localState.shareableWebUrl,
    desktopSettings: localState.desktopSettings,
  }, null, 2);
}

async function copyDiagnostics() {
  clipboard.writeText(getDiagnosticsText());
  await dialog.showMessageBox(desktopWindow?.getMainWindow() || undefined, {
    type: 'info',
    title: t('diagnosticsCopiedTitle'),
    message: t('diagnosticsCopied'),
  });
}

async function copyLocalWebUrl() {
  await localServer.ensureLocalServer();
  const shareableUrl = localServer.getShareableWebUrl();
  const localUrl = localServer.getLocalServerUrl();

  if (!shareableUrl) {
    throw new Error(t('urlUnavailable'));
  }

  clipboard.writeText(shareableUrl);
  const isLanUrl = shareableUrl !== localUrl;
  await dialog.showMessageBox(desktopWindow?.getMainWindow() || undefined, {
    type: 'info',
    title: t('urlCopiedTitle'),
    message: isLanUrl ? t('lanUrlCopied') : t('localUrlCopied'),
    detail: isLanUrl
      ? `${shareableUrl}\n\n${t('lanUrlHint')}`
      : shareableUrl,
  });

  return getDesktopState();
}

async function openLocalWebUi() {
  await localServer.ensureLocalServer();
  const url = localServer.getShareableWebUrl() || localServer.getLocalServerUrl();
  if (!url) {
    throw new Error(t('urlUnavailable'));
  }

  await openExternalUrl(url);
  return getDesktopState();
}

async function updateDesktopSetting(key, value) {
  await localServer.updateDesktopSetting(key, value);
  syncDesktopState();
  return getDesktopState();
}

async function openLocalInDesktop() {
  if (startupError) {
    await desktopWindow.showErrorPage(getStartupErrorPath());
  } else if (localServer.getLocalServerUrl()) {
    await desktopWindow.showTarget({ kind: 'local', name: 'Local CodeCLI', url: localServer.getLocalServerUrl() });
  } else {
    await desktopWindow.showLocalStartupTarget(localServer.getPendingTarget(), localServer.getStartupLogs());
  }
  return getDesktopState();
}

async function openNotificationTarget({ targetUrl, sessionId = null }) {
  await showMainWindow();
  await openLocalInDesktop();
  const destination = new URL(sessionId ? `/session/${encodeURIComponent(sessionId)}` : '/', targetUrl).toString();
  await desktopWindow.navigateActiveView(destination);
  return getDesktopState();
}

async function getLocalAuthToken() {
  const url = localServer?.getLocalServerUrl();
  if (!url) return null;
  return (await desktopWindow?.readAuthTokenForTarget(url)) || null;
}

function isStartupErrorSender(event) {
  const url = event.senderFrame?.url || '';
  return url.startsWith('file:') && url.endsWith('/startup/error.html');
}

/** The system's own folder window, for the "new project" dialog. Null when it is cancelled. */
async function chooseFolder(event, defaultPath) {
  if (!isLocalAppSender(event)) return null;
  const options = {
    properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
    ...(typeof defaultPath === 'string' && defaultPath ? { defaultPath } : {}),
  };
  const parent = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled ? null : result.filePaths[0] || null;
}

/** A path clicked in the chat, already checked by the server. A file is selected in its folder, never opened. */
async function revealPath(event, target) {
  if (!isLocalAppSender(event) || typeof target !== 'string' || !path.isAbsolute(target) || /^[\\/]{2}/.test(target)) return;
  if ((await fs.stat(target)).isDirectory()) await shell.openPath(target);
  else shell.showItemInFolder(target);
}

function registerIpcHandlers() {
  ipcMain.handle('codecli-desktop:get-update', (event) => (isLocalAppSender(event) && updater?.getState()) || null);
  ipcMain.on('codecli-desktop:check-updates', (event) => {
    if (isLocalAppSender(event)) checkUpdates();
  });
  const startupBridge = createStartupBridge({ get: getOpenAtLogin, set: setOpenAtLogin });
  ipcMain.handle('codecli-desktop:get-startup', startupBridge.get);
  ipcMain.handle('codecli-desktop:set-startup', startupBridge.set);
  ipcMain.handle('codecli-desktop:reveal-path', revealPath);
  ipcMain.handle('cloudcli-desktop:choose-folder', chooseFolder);
  ipcMain.handle('cloudcli-desktop:get-startup-error', (event) => {
    if (!isStartupErrorSender(event)) return null;
    return {
      ...(startupError || { message: '', logs: [] }),
      language: getLanguage(),
      texts: { title: t('serverDidNotStart'), retry: t('retry'), showLogs: t('showLogs'), noLogs: t('noLogs') },
    };
  });
  ipcMain.handle('cloudcli-desktop:retry-startup', async (event) => {
    if (!isStartupErrorSender(event)) return;
    await retryStartup();
  });
  ipcMain.on('cloudcli-desktop:show-logs', (event) => {
    if (isStartupErrorSender(event)) showLogs();
  });
  ipcMain.on('codecli-desktop:set-language', (event, language) => {
    if (!isLocalAppSender(event) || !saveLanguage(getLanguagePath(), language)) return;
    syncDesktopState();
  });
  ipcMain.handle('cloudcli-desktop:get-state', () => getDesktopState());
  ipcMain.handle('cloudcli-desktop:update-desktop-notifications', async (_event, settings) => {
    await desktopNotifications?.saveSettings(settings);
    return getDesktopState();
  });
}

function registerAppEvents() {
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      if (desktopWindow) {
        void desktopWindow.createWindow().then(() => openLocalInDesktop())
          .catch((error) => showError(t('openFailed'), error));
      } else {
        void createDesktopWindow();
      }
      return;
    }
    const window = desktopWindow?.getMainWindow();
    if (window) bringToFront(window);
  });

  // Senza questo Electron esce alla chiusura dell'ultima finestra: dopo un avvio nascosto
  // chiudere la finestra dei log fermerebbe app e server.
  app.on('window-all-closed', () => {
    if (decideAllWindowsClosed({ quitRequested }) === 'quit') app.quit();
  });

  app.on('before-quit', () => {
    quitRequested = true;
    desktopNotifications?.stop();
    supervisor?.stop();
  });

  app.on('before-quit', (event) => {
    if (isQuitting || !localServer?.hasOwnedServer()) return;
    if (localServer.getSettings().keepLocalServerRunning) {
      localServer.detachOwnedServer();
      return;
    }

    event.preventDefault();
    isQuitting = true;
    void localServer.shutdownOwnedServer().finally(() => app.quit());
  });

}

async function createDesktopWindow({ showWindow = true } = {}) {
  desktopWindow = new DesktopWindowManager({
    appName: APP_NAME,
    getWindowIconPath,
    getPreloadPath,
    openExternalUrl,
    getDesktopState,
    getLocalState,
    getTrayState,
    actions: {
      tray: {
        open: guarded('openFailed', async () => {
          await showMainWindow();
          await openLocalInDesktop();
        }),
        openInBrowser: guarded('openWebFailed', openLocalWebUi),
        copyLanUrl: guarded('copyLanFailed', copyLocalWebUrl),
        restartServer: guarded('restartFailed', restartServer),
        showLogs: guarded('showLogsFailed', showLogs),
        toggleOpenAtLogin: guarded('openAtLoginFailed', toggleOpenAtLogin),
        toggleKeepServerRunning: guarded('settingFailed', () => updateDesktopSetting(
          'keepLocalServerRunning',
          !localServer.getSettings().keepLocalServerRunning,
        )),
        checkUpdates,
        quit: guarded('quitFailed', quitApp),
      },
      shouldHideOnClose: () => decideWindowClose({ quitRequested }) === 'hide',
      copyDiagnostics,
      getActiveTarget: () => activeTarget,
      openLocalInDesktop,
      openLocalWebUi,
      setActiveTarget,
      showError,
      copyLocalWebUrl,
    },
  });

  desktopWindow.createTray();
  desktopWindow.configurePermissions();
  if (showWindow) {
    await desktopWindow.createWindow();
  }
}

function registerSingleInstance() {
  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    app.quit();
    return false;
  }

  app.on('second-instance', () => {
    if (!desktopWindow) return;
    const window = desktopWindow.getMainWindow();
    if (decideReveal(window) === 'create') {
      // Avviata nascosta: rilanciare l'app deve aprirla, come "Apri" nel tray.
      void showMainWindow().then(() => openLocalInDesktop())
        .catch((error) => showError(t('openFailed'), error));
      return;
    }
    bringToFront(window);
  });

  return true;
}

async function bootstrap() {
  app.name = APP_NAME;
  app.setName(APP_NAME);
  process.title = APP_NAME;

  await app.whenReady();
  loadLanguage(getLanguagePath(), app.getPreferredSystemLanguages());
  try {
    migrateLegacyLoginItem();
  } catch (error) {
    console.error('[Startup] vecchia voce di avvio con Windows non aggiornata:', error?.message || error);
  }
  app.setName(APP_NAME);
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    copyright: t('basedOn'),
  });

  localServer = new LocalServerController({
    appRoot: getAppRoot(),
    settingsPath: getSettingsPath(),
    isPackaged: app.isPackaged,
    appVersion: app.getVersion(),
    onChange: syncDesktopState,
  });
  desktopNotifications = new DesktopNotificationsController({
    settingsPath: getDesktopNotificationsSettingsPath(),
    appVersion: app.getVersion(),
    appName: APP_NAME,
    getTargetUrl: () => localServer.getLocalServerUrl(),
    getAuthToken: getLocalAuthToken,
    getIconPath: getWindowIconPath,
    openNotificationTarget,
    onChange: syncDesktopState,
  });

  await localServer.loadDesktopSettings();
  await desktopNotifications.loadSettings();

  updater = createUpdater();
  registerIpcHandlers();
  registerAppEvents();
  // Con --hidden (avvio con Windows) si parte solo nel tray, senza finestra.
  await createDesktopWindow({ showWindow: !startHidden });
  // The update question comes before the server, also when started hidden with Windows (then it
  // stands on its own): the server starts only once there is nothing to install or the person has
  // said no. Meanwhile the window, if there is one, shows the startup page.
  if (desktopWindow.getMainWindow()) {
    await desktopWindow.showLocalStartupTarget(localServer.getPendingTarget(), localServer.getStartupLogs());
  }
  const started = await checkUpdateThenStart({
    checkForUpdate: async () => updater?.checkAtStartup(),
    onCheckError: (error) => showError(t('updateFailed'), error),
    isQuitting: () => quitRequested,
    startServer,
  });
  if (!started) return;
  new DuplicateServerCleaner({
    getOwnPort: () => localServer.localServerPort,
    log: (line) => localServer.appendStartupLog(line),
  }).start();
  if (updater) setInterval(() => void updater.checkQuietly(), UPDATE_CHECK_INTERVAL_MS);
}

if (registerSingleInstance()) {
  bootstrap().catch(async (error) => {
    await showError(t('startFailed'), error);
    app.quit();
  });
}
