/** The work queue of each project: the server wires its service and routes; its rules go into every Claude session's prompt. */
export { ensureCodaDir, readCodaSnapshot } from './coda.service.js';
export { codaPromptFor } from './coda-prompt.js';
export { createCodaService } from './coda-requests.service.js';
export { createCodaRouter } from './coda.routes.js';
