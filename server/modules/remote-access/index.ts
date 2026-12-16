// Used by the server entrypoint to mount the settings page's access from outside the home network.
export { createRemoteAccessRouter } from './remote-access.routes.js';
export { createRemoteAccessService, findTailscaleBinary, runCommand } from './remote-access.service.js';
