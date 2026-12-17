const { contextBridge, ipcRenderer } = require('electron');

function isLocalAppOrigin(location) {
  return location.protocol === 'http:'
    && (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
}

function onDesktopStateUpdated(callback) {
  const listener = (_event, state) => callback(state);
  ipcRenderer.on('cloudcli-desktop:state-updated', listener);
  return () => {
    ipcRenderer.removeListener('cloudcli-desktop:state-updated', listener);
  };
}

function isStartupErrorPage(location) {
  return location.protocol === 'file:' && location.pathname.endsWith('/electron/startup/error.html');
}

if (isStartupErrorPage(window.location)) {
  contextBridge.exposeInMainWorld('cloudcliDesktop', {
    getError: () => ipcRenderer.invoke('cloudcli-desktop:get-startup-error'),
    retry: () => ipcRenderer.invoke('cloudcli-desktop:retry-startup'),
    showLogs: () => ipcRenderer.send('cloudcli-desktop:show-logs'),
  });
}

if (isLocalAppOrigin(window.location)) {
  contextBridge.exposeInMainWorld('cloudcliDesktopNotifications', {
    getState: () => ipcRenderer.invoke('cloudcli-desktop:get-state'),
    update: (settings) => ipcRenderer.invoke('cloudcli-desktop:update-desktop-notifications', settings),
    onStateUpdated: onDesktopStateUpdated,
  });
  contextBridge.exposeInMainWorld('codecliDesktopLanguage', {
    set: (language) => ipcRenderer.send('codecli-desktop:set-language', language),
  });
  contextBridge.exposeInMainWorld('codecliDesktopUpdates', {
    getState: () => ipcRenderer.invoke('codecli-desktop:get-update'),
    check: () => ipcRenderer.send('codecli-desktop:check-updates'),
    onChanged: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('codecli-desktop:update-changed', listener);
      return () => ipcRenderer.removeListener('codecli-desktop:update-changed', listener);
    },
  });
  contextBridge.exposeInMainWorld('codecliDesktopStartup', {
    get: () => ipcRenderer.invoke('codecli-desktop:get-startup'),
    set: (isEnabled) => ipcRenderer.invoke('codecli-desktop:set-startup', isEnabled),
  });
  contextBridge.exposeInMainWorld('codecliDesktopFolders', {
    choose: (defaultPath) => ipcRenderer.invoke('cloudcli-desktop:choose-folder', defaultPath),
    reveal: (path) => ipcRenderer.invoke('codecli-desktop:reveal-path', path),
  });
}
