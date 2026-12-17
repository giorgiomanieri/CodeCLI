/** Whether a message comes from CodeCLI's own page on this computer. Used by main.js for every channel that acts on the system. */
export function isLocalAppSender(event) {
  try {
    const url = new URL(event.senderFrame?.url || '');
    return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
  } catch {
    return false;
  }
}

/** The settings page's way to the "open at login" choice of the tray menu. Used by main.js. */
export function createStartupBridge({ get, set }) {
  return {
    get: (event) => isLocalAppSender(event) && get(),
    set: (event, isEnabled) => {
      if (!isLocalAppSender(event)) return false;
      if (typeof isEnabled === 'boolean') set(isEnabled);
      return get();
    },
  };
}
