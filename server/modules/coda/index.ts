/** The work queue of each project: read by the coda routes; its rules go into every Claude session's prompt. */
export { ensureCodaDir, readCodaSnapshot } from './coda.service.js';
export { codaPromptFor } from './coda-prompt.js';
