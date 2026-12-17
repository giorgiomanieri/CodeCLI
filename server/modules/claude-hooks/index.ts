export { claudeHooksRegistry, createClaudeHooksRegistry } from './claude-hooks.registry.js';
export type { ClaudeHooksRegistry, HookDecision, WatcherClient } from './claude-hooks.registry.js';
export { createClaudeHooksActivityRouter, createClaudeHooksRouter, isLoopbackAddress } from './claude-hooks.routes.js';
export { createAppSessionResolver } from './claude-hooks.session-resolver.js';
export { createAgentsBusyRouter, createSessionBusyCheck, idleCloseMsFor } from './claude-hooks.session-busy.js';
export { sessionActivityTracker } from './claude-hooks.activity.js';
export type { AgentActivity, SessionActivityState } from './claude-hooks.activity.js';
export {
  claudeHooksDescriptorPath,
  getOrCreateClaudeHooksToken,
  removeClaudeHooksDescriptor,
  writeClaudeHooksDescriptor,
} from './claude-hooks.token.js';
export { getHookStatus, installHooks, uninstallHooks, upgradeInstalledHooks } from './claude-hooks.installer.js';
export { createClaudeHooksSettingsRouter } from './claude-hooks.settings.routes.js';
export { handleHookPermissionResponse, handleTerminalHooksPresence, handleTerminalHooksWatch } from './claude-hooks.websocket.js';
