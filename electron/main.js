import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DesktopWindowManager } from './desktopWindow.js';
import { DesktopNotificationsController } from './desktopNotifications.js';
import { LocalServerController } from './localServer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const APP_NAME = 'CloudCLI';
const APP_USER_MODEL_ID = 'ai.cloudcli.desktop';

if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

let activeTarget = { kind: 'local', name: APP_NAME, url: null };
let desktopWindow = null;
let localServer = null;
let desktopNotifications = null;
let isQuitting = false;

function getAppRoot() {
  return app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..');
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

// Overrides the server status derived from the URL while a restart runs or after it failed.
// The supervisor (Task 5) will take over this role.
let serverStatusOverride = null;

function getOpenAtLogin() {
  return app.getLoginItemSettings({ args: LOGIN_ITEM_ARGS }).openAtLogin;
}

function getTrayState() {
  const hasLanAddress = Boolean(localServer.getLanAddress());
  return {
    lanUrl: hasLanAddress ? localServer.getShareableWebUrl() : null,
    owned: localServer.isOwnedServer(),
    serverStatus: serverStatusOverride || (localServer.getLocalServerUrl() ? 'ok' : 'down'),
    openAtLogin: getOpenAtLogin(),
    keepServerRunning: Boolean(localServer.getSettings().keepLocalServerRunning),
  };
}

function guarded(title, action) {
  return () => void Promise.resolve().then(action).catch((error) => showError(title, error));
}

async function restartServer() {
  serverStatusOverride = 'restarting';
  syncDesktopState();
  try {
    await localServer.restartOwnedServer();
    serverStatusOverride = null;
  } catch (error) {
    serverStatusOverride = 'failed';
    throw error;
  } finally {
    syncDesktopState();
  }
  await openLocalInDesktop();
}

function showLogs() {
  const logs = localServer.getStartupLogs();
  desktopWindow.showLogsWindow(logs.length ? logs.join('\n') : 'Nessun log disponibile.');
}

function toggleOpenAtLogin() {
  app.setLoginItemSettings({ openAtLogin: !getOpenAtLogin(), args: LOGIN_ITEM_ARGS });
  desktopWindow.buildTrayMenu();
}

async function showMainWindow() {
  if (!desktopWindow.getMainWindow()) {
    await desktopWindow.createWindow();
  }
  const window = desktopWindow.getMainWindow();
  if (window?.isMinimized()) window.restore();
  window?.show();
  window?.focus();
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

function isExpectedNavigationAbort(error) {
  const message = error instanceof Error ? error.message : String(error);
  return error?.code === 'ERR_ABORTED' || message.includes('ERR_ABORTED') || message.includes('(-3)');
}

function syncDesktopState() {
  if (!desktopWindow) return;
  desktopWindow.buildAppMenu();
  desktopWindow.emitDesktopState();
  if (!localServer?.getLocalServerUrl()) {
    void desktopWindow.showLocalStartupTarget(localServer.getPendingTarget(), localServer.getStartupLogs())
      .catch((error) => {
        if (isExpectedNavigationAbort(error)) return;
        void showError('Impossibile aggiornare il log di avvio', error);
      });
  }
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
    title: 'Diagnostica copiata',
    message: 'La diagnostica di CloudCLI desktop è stata copiata negli appunti.',
  });
}

async function copyLocalWebUrl() {
  await localServer.ensureLocalServer();
  const shareableUrl = localServer.getShareableWebUrl();
  const localUrl = localServer.getLocalServerUrl();

  if (!shareableUrl) {
    throw new Error('L\'URL locale di CloudCLI non è ancora disponibile.');
  }

  clipboard.writeText(shareableUrl);
  const isLanUrl = shareableUrl !== localUrl;
  await dialog.showMessageBox(desktopWindow?.getMainWindow() || undefined, {
    type: 'info',
    title: 'URL copiato',
    message: isLanUrl ? 'URL di rete locale copiato.' : 'URL locale copiato.',
    detail: isLanUrl
      ? `${shareableUrl}\n\nUsa questo URL da un altro dispositivo sulla stessa rete.`
      : shareableUrl,
  });

  return getDesktopState();
}

async function openLocalWebUi() {
  await localServer.ensureLocalServer();
  const url = localServer.getShareableWebUrl() || localServer.getLocalServerUrl();
  if (!url) {
    throw new Error('L\'URL locale di CloudCLI non è ancora disponibile.');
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
  if (localServer.getLocalServerUrl()) {
    await desktopWindow.showTarget(await localServer.getResolvedTarget());
    return getDesktopState();
  }

  const pendingTarget = localServer.getPendingTarget();
  setActiveTarget(pendingTarget);
  await desktopWindow.showLocalStartupTarget(pendingTarget, localServer.getStartupLogs());
  desktopWindow.emitDesktopState();

  const target = await localServer.getResolvedTarget();
  await desktopWindow.showTarget(target);
  return getDesktopState();
}

async function openNotificationTarget({ targetUrl, sessionId = null }) {
  const window = desktopWindow?.getMainWindow();
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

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

function registerIpcHandlers() {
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
          .catch((error) => showError('Impossibile aprire CloudCLI', error));
      } else {
        void createDesktopWindow();
      }
      return;
    }
    const window = desktopWindow?.getMainWindow();
    if (window) {
      window.show();
      window.focus();
    }
  });

  app.on('before-quit', () => {
    desktopNotifications?.stop();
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

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

async function createDesktopWindow() {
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
        open: guarded('Impossibile aprire CloudCLI', async () => {
          await showMainWindow();
          await openLocalInDesktop();
        }),
        openInBrowser: guarded('Impossibile aprire l\'interfaccia web', openLocalWebUi),
        copyLanUrl: guarded('Impossibile copiare l\'indirizzo LAN', copyLocalWebUrl),
        restartServer: guarded('Impossibile riavviare il server', restartServer),
        showLogs: guarded('Impossibile mostrare i log', showLogs),
        toggleOpenAtLogin: guarded('Impossibile cambiare l\'avvio con Windows', toggleOpenAtLogin),
        toggleKeepServerRunning: guarded('Impossibile cambiare l\'impostazione', () => updateDesktopSetting(
          'keepLocalServerRunning',
          !localServer.getSettings().keepLocalServerRunning,
        )),
        quit: () => app.quit(),
      },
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
  await desktopWindow.createWindow();
}

function registerSingleInstance() {
  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    app.quit();
    return false;
  }

  app.on('second-instance', () => {
    const window = desktopWindow?.getMainWindow();
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });

  return true;
}

async function bootstrap() {
  app.name = APP_NAME;
  app.setName(APP_NAME);
  process.title = APP_NAME;

  await app.whenReady();
  app.setName(APP_NAME);
  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    copyright: 'CloudCLI',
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

  registerIpcHandlers();
  registerAppEvents();
  await createDesktopWindow();
  await openLocalInDesktop();
  void desktopNotifications.sync().catch((error) => console.error('[DesktopNotifications] sync failed:', error?.message || error));
}

if (registerSingleInstance()) {
  bootstrap().catch(async (error) => {
    await showError('Avvio di CloudCLI non riuscito', error);
    app.quit();
  });
}
