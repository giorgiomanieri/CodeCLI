import { BrowserWindow, Menu, Tray, clipboard, nativeImage, session, webContents as electronWebContents } from 'electron';

import { t } from './i18n.js';
import { bringToFront, decideReveal } from './startup/flow.js';
import { buildAppHideMenuItem, buildTrayMenuTemplate } from './trayMenu.js';
import { ViewHost } from './viewHost.js';

const LOCAL_VIEW_ID = 'local';
const AUTH_TOKEN_STORAGE_KEY = 'auth-token';

function isAllowedPermissionOrigin(sourceUrl) {
  try {
    const source = new URL(sourceUrl);
    return (source.hostname === '127.0.0.1' || source.hostname === 'localhost') && source.protocol === 'http:';
  } catch {
    return false;
  }
}

function getWebContentsProcessId(contents) {
  return {
    osProcessId: typeof contents.getOSProcessId === 'function' ? contents.getOSProcessId() : null,
    processId: typeof contents.getProcessId === 'function' ? contents.getProcessId() : null,
  };
}

export class DesktopWindowManager {
  constructor({
    appName,
    getWindowIconPath,
    getPreloadPath,
    openExternalUrl,
    getDesktopState,
    getLocalState,
    getTrayState,
    actions,
  }) {
    this.appName = appName;
    this.getWindowIconPath = getWindowIconPath;
    this.getPreloadPath = getPreloadPath;
    this.openExternalUrl = openExternalUrl;
    this.getDesktopState = getDesktopState;
    this.getLocalState = getLocalState;
    this.getTrayState = getTrayState;
    this.actions = actions;

    this.mainWindow = null;
    this.tray = null;
    this.logsWindow = null;
    this.hasExplainedTray = false;
    this.viewHost = new ViewHost({
      appName: this.appName,
      getMainWindow: () => this.mainWindow,
      getContentViewBounds: () => this.getContentViewBounds(),
      getPreloadPath: this.getPreloadPath,
      openExternalUrl: this.openExternalUrl,
      showError: this.actions.showError,
    });
  }

  getMainWindow() {
    return this.mainWindow;
  }

  getTrayImage() {
    const image = nativeImage.createFromPath(this.getWindowIconPath());
    return image.resize({ width: 18, height: 18 });
  }

  getContentViewBounds() {
    if (!this.mainWindow) return { x: 0, y: 0, width: 0, height: 0 };
    const [width, height] = this.mainWindow.getContentSize();
    return { x: 0, y: 0, width, height };
  }

  async showLocalStartupTarget(target, logs) {
    await this.viewHost.showLocalStartupTarget(LOCAL_VIEW_ID, target, logs);
  }

  async showErrorPage(filePath) {
    if (!this.mainWindow) return;
    await this.viewHost.showFilePage(LOCAL_VIEW_ID, filePath);
  }

  async showContentTarget(target) {
    return this.viewHost.showContentTarget(LOCAL_VIEW_ID, target);
  }

  emitDesktopState() {
    const state = this.getDesktopState();
    if (this.mainWindow && !this.mainWindow.webContents.isDestroyed()) {
      this.mainWindow.webContents.send('cloudcli-desktop:state-updated', state);
    }
  }

  async showTarget(target) {
    if (!this.mainWindow) return;
    this.actions.setActiveTarget(target);
    this.buildAppMenu();
    this.mainWindow.setTitle(this.appName);
    const finalUrl = await this.showContentTarget(target);
    this.emitDesktopState();
    return finalUrl;
  }

  async navigateActiveView(url) {
    const navigated = await this.viewHost.navigateActiveView(url);
    this.emitDesktopState();
    return navigated;
  }

  async readAuthTokenForTarget(url) {
    return this.viewHost.readLocalStorageValueForOrigin(url, AUTH_TOKEN_STORAGE_KEY);
  }

  openActiveViewDevTools() {
    if (this.viewHost.openActiveViewDevTools()) return;
    void this.actions.showError(t('noActiveView'), new Error(t('viewNotLoaded')));
  }

  copyWebContentsDiagnostics() {
    const viewDiagnostics = this.viewHost.getTabViewDiagnostics();
    const viewByContentsId = new Map(
      viewDiagnostics
        .filter((item) => item.webContentsId != null)
        .map((item) => [item.webContentsId, item])
    );

    const rows = electronWebContents.getAllWebContents().map((contents) => {
      const destroyed = contents.isDestroyed();
      const processIds = destroyed ? { osProcessId: null, processId: null } : getWebContentsProcessId(contents);
      const view = viewByContentsId.get(contents.id);
      let owner = 'unknown';
      if (this.mainWindow?.webContents?.id === contents.id) {
        owner = 'main-window';
      } else if (view) {
        owner = `browser-view:${view.tabId}`;
      }

      return {
        id: contents.id,
        owner,
        osProcessId: processIds.osProcessId,
        processId: processIds.processId,
        url: destroyed ? null : contents.getURL(),
        title: destroyed ? null : contents.getTitle(),
        destroyed,
        focused: destroyed || typeof contents.isFocused !== 'function' ? false : contents.isFocused(),
        attached: view ? view.attached : null,
        active: view ? view.active : null,
      };
    });

    clipboard.writeText(JSON.stringify({
      generatedAt: new Date().toISOString(),
      views: viewDiagnostics,
      webContents: rows,
    }, null, 2));
  }

  buildAppMenu() {
    if (!this.mainWindow) return;

    const template = [
      {
        label: this.appName,
        submenu: [
          { label: t('about', { app: this.appName }), role: 'about' },
          {
            label: t('copyDiagnostics'),
            click: () => void this.actions.copyDiagnostics(),
          },
          { type: 'separator' },
          {
            label: t('hide', { app: this.appName }),
            role: 'hide',
            visible: process.platform === 'darwin',
          },
          buildAppHideMenuItem(this.appName, () => this.hideToTray()),
        ],
      },
      {
        label: t('edit'),
        submenu: [
          { label: t('undo'), role: 'undo' },
          { label: t('redo'), role: 'redo' },
          { type: 'separator' },
          { label: t('cut'), role: 'cut' },
          { label: t('copy'), role: 'copy' },
          { label: t('paste'), role: 'paste' },
          { label: t('selectAll'), role: 'selectAll' },
        ],
      },
      {
        label: t('view'),
        submenu: [
          { label: t('reload'), role: 'reload' },
          { label: t('forceReload'), role: 'forceReload' },
          { label: t('devTools'), role: 'toggleDevTools' },
          {
            label: t('viewDevTools'),
            click: () => this.openActiveViewDevTools(),
          },
          {
            label: t('copyWebContents'),
            click: () => this.copyWebContentsDiagnostics(),
          },
          { type: 'separator' },
          { label: t('resetZoom'), role: 'resetZoom' },
          { label: t('zoomIn'), role: 'zoomIn' },
          { label: t('zoomOut'), role: 'zoomOut' },
          { type: 'separator' },
          { label: t('fullScreen'), role: 'togglefullscreen' },
        ],
      },
      {
        label: t('window'),
        submenu: [
          { label: t('minimize'), role: 'minimize' },
          { label: t('zoomWindow'), role: 'zoom' },
          ...(process.platform === 'darwin' ? [{ type: 'separator' }, { label: t('bringToFront'), role: 'front' }] : []),
        ],
      },
    ];

    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    this.buildTrayMenu();
  }

  /** La finestra sparisce, app e server restano attivi nel tray. La prima volta lo dice, o sembrerebbe chiusa. */
  hideToTray() {
    this.mainWindow?.hide();
    if (this.hasExplainedTray || process.platform !== 'win32' || !this.tray) return;
    this.hasExplainedTray = true;
    this.tray.displayBalloon({
      iconType: 'info',
      title: t('stillRunningTitle', { app: this.appName }),
      content: t('stillRunningText'),
    });
  }

  buildTrayMenu() {
    if (!this.tray) return;
    const template = buildTrayMenuTemplate(this.getTrayState(), this.actions.tray);

    this.tray.setToolTip(this.appName);
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  showLogsWindow(text) {
    if (this.logsWindow && !this.logsWindow.isDestroyed()) {
      this.logsWindow.focus();
      return;
    }
    const logsWindow = new BrowserWindow({
      width: 820,
      height: 560,
      title: `${t('logs')} - ${this.appName}`,
      icon: this.getWindowIconPath(),
      autoHideMenuBar: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const escaped = String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const html = `<!doctype html><meta charset="utf-8"><title>${t('logs')}</title><body style="margin:0;background:#111;color:#ddd"><pre style="margin:0;padding:12px;font:12px/1.4 Consolas,monospace;white-space:pre-wrap">${escaped}</pre></body>`;
    void logsWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    logsWindow.on('closed', () => {
      if (this.logsWindow === logsWindow) this.logsWindow = null;
    });
    this.logsWindow = logsWindow;
  }

  configurePermissions() {
    const isAllowedPermission = (webContents, permission) => {
      // fullscreen: il pulsante schermo intero dei video nella chat.
      const allowedPermissions = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'media', 'notifications']);
      return isAllowedPermissionOrigin(webContents.getURL()) && allowedPermissions.has(permission);
    };

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      callback(isAllowedPermission(webContents, permission));
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
      if (!webContents) return false;
      return isAllowedPermission(webContents, permission);
    });
  }

  createTray() {
    if (this.tray) return;
    this.tray = new Tray(this.getTrayImage());
    this.tray.on('click', () => {
      const reveal = decideReveal(this.mainWindow);
      if (reveal === 'create') {
        // Dopo un avvio nascosto non c'è ancora una finestra: la si apre come "Apri".
        void this.actions.tray.open();
      } else {
        bringToFront(this.mainWindow);
      }
    });
    this.buildTrayMenu();
  }

  async createWindow() {
    this.mainWindow = new BrowserWindow({
      width: 1440,
      height: 960,
      minWidth: 1024,
      minHeight: 720,
      show: false,
      backgroundColor: '#0f172a',
      title: this.appName,
      icon: this.getWindowIconPath(),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: this.getPreloadPath(),
      },
    });

    this.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      void this.openExternalUrl(url).catch((error) => this.actions.showError(t('linkFailed'), error));
      return { action: 'deny' };
    });

    this.mainWindow.on('resize', () => {
      this.viewHost.resizeActiveView();
    });
    // A combined move+resize (e.g. maximize, left/top edge drags on Linux) can emit 'resize'
    // before the content area is laid out, so re-apply the view bounds once layout settles.
    this.mainWindow.contentView.on('bounds-changed', () => {
      this.viewHost.resizeActiveView();
    });

    this.mainWindow.on('close', (event) => {
      if (this.actions.shouldHideOnClose?.()) {
        event.preventDefault();
        this.hideToTray();
      }
    });

    this.mainWindow.on('closed', () => {
      this.viewHost.clear();
      this.mainWindow = null;
    });

    this.buildAppMenu();
    // Subito, non a 'ready-to-show': la finestra non carica una pagina sua (l'interfaccia sta nella
    // vista di ViewHost), quindi quell'evento non arriva e resterebbe nascosta.
    bringToFront(this.mainWindow);
  }
}
