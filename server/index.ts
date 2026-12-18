#!/usr/bin/env node
// Load environment variables before other imports execute.
import './load-env.js';
import { guardStdioAgainstBrokenPipe } from './shared/stdio-guard.js';
import fs, { promises as fsPromises } from 'fs';
import path from 'path';
import http from 'http';

import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';

import { APP_ID, appDataDir, DEFAULT_SERVER_PORT } from '@/shared/app-identity.js';
import { ensureClaudeOnPath } from './shared/claude-cli-path.js';
import { codeModeSettingsEnv } from './shared/claude-code-mode.js';
import { writeSessionPrompt } from '@/shared/claude-session-prompt.js';
import { areTaskToolsEnabled, taskToolsSettingsEnv } from '@/shared/claude-task-list.js';
import { writeNestedSessionsMcpConfig } from '@/shared/nested-sessions-mcp.js';
import { AppError, findApplicationRoot, getModuleDirectory, IS_PLATFORM, isLocalRequest, resolveClaudeConfigDir, terminalTextStyles } from '@/shared/utils.js';
import {
    closeSessionsWatcher,
    closeSubagentsWatcher,
    initializeSessionsWatcher,
    initializeSubagentsWatcher,
    hasRecentSubagentWrite,
    providerRuntimeService,
    reapOrphanedOpenCodeServers,
} from '@/modules/providers/index.js';
import {
    broadcastSessionUpserted,
    broadcastToConnectedClients,
    cancelSessionTerminalEnd,
    chatRunRegistry,
    claudeTranscriptExists,
    createWebSocketServer,
    endSessionTerminalWhenIdle,
    listLivePtySessionIds,
    openSessionTerminal,
    noteClaudeHookEvent,
    runDetachedChatTurn,
} from '@/modules/websocket/index.js';

import { getConnectableHost } from '../shared/networkHosts.js';

import { createGitModule } from './modules/git/index.js';
import {
    authenticateToken,
    authenticateWebSocket,
    authRoutes,
    generateToken,
    setPhoneCheck,
    validateApiKey,
} from './modules/auth/index.js';
import { taskmasterRoutes } from './modules/taskmaster/index.js';
import { commandsRoutes } from './modules/commands/index.js';
import { settingsRoutes } from './modules/settings/index.js';
import { createSystemModule } from './modules/system/index.js';
import { createRemoteAccessRouter, createRemoteAccessService, findTailscaleBinary, runCommand } from './modules/remote-access/index.js';
import { createCloudflareTunnelModule } from './modules/cloudflare-tunnel/index.js';
import { createPhonesRouter, createPhonesService, createTunnelServer } from './modules/phones/index.js';
import { createAgentModule } from './modules/agent/index.js';
import { createProjectToolsService, createSessionMoveService, createSessionMovesRouter } from './modules/projects/index.js';
import projectModuleRoutes from './modules/projects/projects.routes.js';
import notificationRoutes from './modules/notifications/notifications.routes.js';
import { createClaudeModsRoutes } from './modules/claude-mods/index.js';
import { codeModeUsageRoutes } from './modules/code-mode-usage/index.js';
import { codaPromptFor, createCodaRouter, createCodaService } from './modules/coda/index.js';
import { createNestedSessionsRouter, createNestedSessionsService, createNestedSessionsToolRouter, createSessionToolsService } from './modules/nested-sessions/index.js';
import { createChromeTasks, createChromeTasksRouter } from './modules/chrome-tasks/index.js';
import { userRoutes } from './modules/user/index.js';
import { createSessionImagesRouter } from './modules/session-images/index.js';
import {
    getPluginPort,
    pluginsRoutes,
    startEnabledPluginServers,
    stopAllPlugins,
} from './modules/plugins/index.js';
import providerRoutes from './modules/providers/provider.routes.js';
import { voiceRoutes } from './modules/voice/index.js';
import {
    closeScheduledMessageDispatcher,
    initializeScheduledMessageDispatcher,
    scheduledMessagesRoutes,
} from './modules/scheduled-messages/index.js';
import browserUseRoutes from './modules/browser-use/browser-use.routes.js';
import { assetsRoutes } from './modules/assets/index.js';
import { fileTreeRoutes } from './modules/file-tree/index.js';
import { worktreesRoutes } from './modules/worktrees/index.js';
import browserUseMcpRoutes from './modules/browser-use/browser-use-mcp.routes.js';
import { claudeHooksRegistry, createAgentsBusyRouter, createAppSessionResolver, createSessionBusyCheck, idleCloseMsFor, isLoopbackAddress, createClaudeHooksActivityRouter, createClaudeHooksRouter, sessionActivityTracker, createClaudeHooksSettingsRouter, getOrCreateClaudeHooksToken, removeClaudeHooksDescriptor, upgradeInstalledHooks, writeClaudeHooksDescriptor } from './modules/claude-hooks/index.js';
import { browserUseService } from './modules/browser-use/browser-use.service.js';
import { initializeDatabase, pairedPhonesDb, sessionsDb, userDb, userPreferencesDb } from './modules/database/index.js';
import { configureWebPush, createNotificationEvent, getPublicKey, notifyUserIfEnabled } from './modules/notifications/index.js';

// Before anything logs: a closed stdout/stderr (desktop app gone) must not end the server.
guardStdioAgainstBrokenPipe();
// Before anything starts `claude` by name: it may be installed without being on PATH.
ensureClaudeOnPath();

const __dirname = getModuleDirectory(import.meta.url);
// The server source runs from /server, while the compiled output runs from /dist-server/server.
// Resolving the app root once keeps every repo-level lookup below aligned across both layouts.
const APP_ROOT = findApplicationRoot(__dirname);
const installMode = fs.existsSync(path.join(APP_ROOT, '.git')) ? 'git' : 'npm';
// Version of the code that is actually running, captured once at process
// startup. This intentionally does NOT re-read package.json per request: after
// an update replaces the files on disk, package.json reflects the NEW version
// while this long-lived process still runs the OLD code. The frontend bundle is
// rebuilt on update, so a mismatch between this value and the frontend's
// build-time version means the server was updated but not restarted.
const RUNNING_VERSION = (() => {
    try {
        return JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')).version || null;
    } catch {
        return null;
    }
})();
const systemRoutes = createSystemModule({
    appRoot: APP_ROOT,
    installMode,
    isPlatform: IS_PLATFORM,
});
console.log('SERVER_PORT from env:', process.env.SERVER_PORT);

const app = express();
const server = http.createServer(app);
const queryClaude = providerRuntimeService.getRunner('claude');
const queryCursor = providerRuntimeService.getRunner('cursor');
const queryCodex = providerRuntimeService.getRunner('codex');
const queryOpenCode = providerRuntimeService.getRunner('opencode');
// Maps the Claude ids in hook input to app sessions; the shell tells it which
// new ids to expect (a resume's fallback), the hooks which /clear happened.
const appSessionResolver = createAppSessionResolver(sessionsDb, {
    onCleared: (appSessionId) => {
        broadcastSessionUpserted(appSessionId).catch((error: unknown) => {
            console.error('[claude-hooks] could not announce a cleared session:', error instanceof Error ? error.message : error);
        });
    },
});
// Whether a session's Claude is at work (a turn open, a subagent running or
// writing): its terminal is then never ended on its own.
const CLAUDE_PROJECTS_ROOT = path.join(resolveClaudeConfigDir(), 'projects');
const isSessionBusy = createSessionBusyCheck({
    isActivityBusy: (appSessionId) => sessionActivityTracker.isBusy(appSessionId),
    providerSessionIdOf: (appSessionId) => sessionsDb.getSessionById(appSessionId)?.provider_session_id ?? null,
    hasRecentSubagentWrite: (providerSessionId, withinMs) =>
        hasRecentSubagentWrite(CLAUDE_PROJECTS_ROOT, providerSessionId, { withinMs }),
});
// "Chiudi le sessioni inattive dopo": never (the default) or after 2 hours.
const readIdleCloseMs = (): number | null => {
    try {
        const userId = userDb.getFirstUser()?.id;
        return userId ? idleCloseMsFor(userPreferencesDb.getPreferences(userId).idleSessionClose) : null;
    } catch {
        return null;
    }
};
const gitRoutes = createGitModule({
    queryClaude,
    queryCursor,
});
const agentRoutes = createAgentModule({
    queryClaude,
    queryCursor,
    queryCodex,
    queryOpenCode,
});

// Single WebSocket server that handles chat, shell, and plugin proxy paths.
// A completed run stays subscribable while its session's background work
// (agents, workflows, backgrounded commands) is still reporting through it.
chatRunRegistry.setRetentionGuard((sessionId) => providerRuntimeService.hasBackgroundWork(sessionId));

const nestedSessionsMcpConfigPath = writeNestedSessionsMcpConfig();
const isSessionRunning = (sessionId: string) => chatRunRegistry.getRun(sessionId)?.status === 'running' || isSessionBusy(sessionId);
const isSessionOpen = (sessionId: string) => listLivePtySessionIds().includes(sessionId);
const nestedSessionsService = createNestedSessionsService({
    announce: broadcastSessionUpserted,
    isRunning: isSessionRunning,
    isOpen: isSessionOpen,
    runTurn: (sessionId, prompt) => runDetachedChatTurn(
        { sessionId, userId: userDb.getFirstUser()?.id ?? null, content: prompt },
        { runtime: providerRuntimeService },
    ),
});

const announceProjectsChanged = () => broadcastToConnectedClients(JSON.stringify({ kind: 'projects_changed' }));
const chromeTasksService = createChromeTasks(() => broadcastToConnectedClients(JSON.stringify({ kind: 'chrome_tasks_changed' })));
const projectToolsService = createProjectToolsService({ announce: announceProjectsChanged });
const sidebarSessionDependencies = {
    announce: announceProjectsChanged,
    isRunning: isSessionRunning,
    endTerminal: (sessionId: string) => { endSessionTerminalWhenIdle(sessionId, isSessionBusy); },
};
const sessionMoveService = createSessionMoveService(sidebarSessionDependencies);
const shellDependencies: Parameters<typeof openSessionTerminal>[1] = {
    resolveProviderSessionId: (sessionId, provider) => {
        const dbSession = sessionsDb.getSessionById(sessionId);
        if (dbSession) {
            return dbSession.provider_session_id ?? null;
        }

        return null;
    },
    transcriptExists: (providerSessionId, projectPath) =>
        claudeTranscriptExists(providerSessionId, projectPath),
    getIdleCloseMs: readIdleCloseMs,
    isSessionBusy: (appSessionId) => isSessionBusy(appSessionId),
    onResumeFallbackPlanned: (appSessionId, fallbackSessionId) =>
        appSessionResolver.expectFallback(appSessionId, fallbackSessionId),
    getMcpConfigPath: () => nestedSessionsMcpConfigPath,
    getClaudeSettingsEnv: (appSessionId) => ({ ...codeModeSettingsEnv(appSessionId), ...taskToolsSettingsEnv() }),
    getSystemPromptPath: (appSessionId) => writeSessionPrompt(areTaskToolsEnabled(), undefined, appSessionId, codaPromptFor(appSessionId)),
    hasOpenHookRequest: (appSessionId) =>
        Boolean(appSessionId) && claudeHooksRegistry.hasOpenPermission(appSessionId as string),
    // A terminal that exits mid-tool sends no PostToolUse: clear its status line.
    onPtyExit: (sessionId) => {
        if (sessionId) {
            claudeHooksRegistry.endToolActivity(sessionId);
            sessionActivityTracker.sessionEnded(sessionId);
        }
    },
};

const sessionToolsService = createSessionToolsService({
    ...sidebarSessionDependencies,
    isOpen: isSessionOpen,
    hasServerTurn: (sessionId) => chatRunRegistry.getRun(sessionId)?.status === 'running',
    openTerminal: (input) => openSessionTerminal(input, shellDependencies),
});

// The queue panel beside the chat: pause and resume reach the session the way a nested session's message does.
const codaService = createCodaService({
    findSession: (sessionId) => sessionsDb.getSessionById(sessionId),
    listSessions: (projectPath) => sessionsDb.getSessionsByProjectPathIncludingArchived(projectPath),
    isOpen: isSessionOpen,
    hasServerTurn: (sessionId) => chatRunRegistry.getRun(sessionId)?.status === 'running',
    typeInTerminal: (input) => openSessionTerminal(input, shellDependencies),
    steer: (sessionId, message) => providerRuntimeService.steer('claude', sessionId, message, {}),
    runTurn: (sessionId, message) => runDetachedChatTurn(
        { sessionId, userId: userDb.getFirstUser()?.id ?? null, content: message },
        { runtime: providerRuntimeService },
    ),
});

// Access from outside through the person's own domain: the tunnel leads to a
// port of its own, where only the paired phones are let through.
const cloudflareTunnel = createCloudflareTunnelModule({ onRemoved: () => phonesService.disconnectAll() });
const phonesService = createPhonesService({
    store: pairedPhonesDb,
    now: Date.now,
    getHostname: async () => (await cloudflareTunnel.service.getStatus()).hostname,
});
setPhoneCheck(phonesService.exists);
const tunnelServer = createTunnelServer({ phones: phonesService, app, mainServer: server });

createWebSocketServer(server, {
    onPhoneSocket: phonesService.trackSocket,
    verifyClient: {
        isPlatform: IS_PLATFORM,
        authenticateWebSocket,
    },
    chat: {
        runtime: providerRuntimeService,
    },
    shell: shellDependencies,
    getPluginPort,
});

app.use(cors({ exposedHeaders: ['X-Refreshed-Token', 'X-Auth-Error'] }));

function createBodyParsers(limit: string) {
    return [
        express.json({
            limit,
            type: (req) => {
                // Skip multipart/form-data requests (for file uploads like images)
                const contentType = req.headers['content-type'] || '';
                if (contentType.includes('multipart/form-data')) {
                    return false;
                }
                return contentType.includes('json');
            }
        }),
        express.urlencoded({ limit, extended: true }),
    ];
}

// Bodies are parsed only after a route's auth check, so an unauthenticated
// client cannot make the server buffer and parse a 50 MB payload. Routes that
// check credentials themselves get a small cap instead.
const parseAuthenticatedBody = createBodyParsers('50mb');
const parsePublicBody = createBodyParsers('1mb');

// Public health check endpoint (no authentication required)
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        // Tells CodeCLI's desktop app this server apart from a CloudCLI one.
        app: APP_ID,
        timestamp: new Date().toISOString(),
        installMode,
        version: RUNNING_VERSION
    });
});

// Optional API key validation (if configured)
app.use('/api', validateApiKey);

// Authentication routes (public)
app.use('/api/auth', parsePublicBody, authRoutes);

// File Tree API Routes (protected)
app.use('/api/file-tree', authenticateToken, parseAuthenticatedBody, fileTreeRoutes);

// Projects API Routes (protected)
app.use('/api/projects', authenticateToken, parseAuthenticatedBody, projectModuleRoutes);

// Chat attachment upload/serving (global ~/.codecli/assets store, protected)
app.use('/api/assets', authenticateToken, parseAuthenticatedBody, assetsRoutes);

// Git API Routes (protected)
app.use('/api/git', authenticateToken, parseAuthenticatedBody, gitRoutes);

// Git worktree management (protected)
app.use('/api/worktrees', authenticateToken, parseAuthenticatedBody, worktreesRoutes);

// TaskMaster API Routes (protected)
app.use('/api/taskmaster', authenticateToken, parseAuthenticatedBody, taskmasterRoutes);

// Commands API Routes (protected)
app.use('/api/commands', authenticateToken, parseAuthenticatedBody, commandsRoutes);

// Settings API Routes (protected)
app.use('/api/settings', authenticateToken, parseAuthenticatedBody, settingsRoutes);

app.use('/api/system', authenticateToken, parseAuthenticatedBody, systemRoutes);

const SERVER_PORT = Number.parseInt(process.env.SERVER_PORT || String(DEFAULT_SERVER_PORT), 10);
// Access from outside the home network, through Tailscale (protected)
app.use('/api/remote-access', authenticateToken, createRemoteAccessRouter(createRemoteAccessService({
    port: SERVER_PORT,
    platform: process.platform,
    findTailscale: findTailscaleBinary,
    run: runCommand,
})));

// The same through Cloudflare, and the phones it is for (the Android app's own calls are checked on the tunnel's port)
app.use('/api/cloudflare-tunnel', authenticateToken, parseAuthenticatedBody, cloudflareTunnel.router);
app.use('/api/phones', parsePublicBody, createPhonesRouter({
    service: phonesService,
    authenticateToken,
    issueSession: (userId, phoneId) => {
        const user = userDb.getUserById(userId);
        if (!user) throw new AppError('Authenticated user is required', { code: 'AUTH_USER_REQUIRED', statusCode: 401 });
        return { token: generateToken({ ...user, phoneId }), user: { id: user.id, username: user.username } };
    },
    getVapidPublicKey: getPublicKey,
}));

app.use('/api/notifications', authenticateToken, parseAuthenticatedBody, notificationRoutes);

// User API Routes (protected)
app.use('/api/user', authenticateToken, parseAuthenticatedBody, userRoutes);

// Plugins API Routes (protected)
app.use('/api/plugins', authenticateToken, parseAuthenticatedBody, pluginsRoutes);

// Browser MCP bridge API (local token protected)
app.use('/api/browser-use-mcp', parsePublicBody, browserUseMcpRoutes);

// The tools Claude creates nested sessions and edits the sidebar's projects and sessions with (loopback + local token protected)
app.use('/api/nested-sessions-mcp', parsePublicBody, createNestedSessionsToolRouter(nestedSessionsService, projectToolsService, sessionToolsService, chromeTasksService, {
    getToken: getOrCreateClaudeHooksToken,
    isLocal: isLoopbackAddress,
}));

// What each session's agent is doing, for the sidebar and chat (protected). Before the hook bridge, which owns the rest of the path.
app.use('/api/claude-hooks/activity', authenticateToken, createClaudeHooksActivityRouter());

// Which live terminals have agents at work: the chat asks before restarting
// one (protected), the desktop app before quitting with its server (loopback only).
const agentsBusyRouter = createAgentsBusyRouter({ listLiveSessionIds: listLivePtySessionIds, isSessionBusy });
app.use('/api/agents-busy', authenticateToken, agentsBusyRouter);
app.use('/api/local/agents-busy', (req, res, next) => {
    if (!isLocalRequest(req)) {
        res.status(403).json({ error: 'Loopback only' });
        return;
    }
    next();
}, agentsBusyRouter);

// Claude Code hook bridge (loopback + local token protected)
app.use('/api/claude-hooks', parsePublicBody, createClaudeHooksRouter({
    getToken: getOrCreateClaudeHooksToken,
    registry: claudeHooksRegistry,
    resolveAppSessionId: appSessionResolver,
    // The terminal of a session whose hooks speak is not waiting in a selection dialog.
    onHookEvent: (sessionId) => noteClaudeHookEvent(sessionId),
    noteSessionEnd: (claudeSessionId, reason) => appSessionResolver.noteSessionEnd(claudeSessionId, reason),
    noteSessionStart: (claudeSessionId, source, appSessionId) => {
      appSessionResolver.noteSessionStart(claudeSessionId, source, appSessionId);
    },
    // A question or a permission for a session no chat shows: the person learns
    // of it from the usual notification (desktop app, push), then opens the chat.
    notifyUnwatched: (sessionId, toolName) => {
        notifyUserIfEnabled({
            userId: userDb.getFirstUser()?.id ?? null,
            // The phones have their own rule, in notifyPhone.
            except: 'phone',
            // The notifications module is JavaScript: its defaults (`sessionId = null`) type the params.
            event: (createNotificationEvent as unknown as (event: Record<string, unknown>) => unknown)({
                provider: 'claude',
                sessionId,
                kind: 'action_required',
                code: 'permission.required',
                meta: { toolName },
                severity: 'warning',
                requiresUserAction: true,
                dedupeKey: `claude:hook:permission:${sessionId}:${toolName}`,
            }),
        });
    },
    notifyPhone: (sessionId, event) => {
        // A tool that only asks is a question too, not something to approve.
        const toolName = event.kind === 'permission' && event.toolName !== 'AskUserQuestion' ? event.toolName : null;
        notifyUserIfEnabled({
            userId: userDb.getFirstUser()?.id ?? null,
            only: 'phone',
            event: (createNotificationEvent as unknown as (event: Record<string, unknown>) => unknown)({
                provider: 'claude',
                sessionId,
                kind: 'action_required',
                code: toolName ? 'permission.required' : 'question.asked',
                meta: toolName ? { toolName } : {},
                severity: 'warning',
                requiresUserAction: true,
                dedupeKey: toolName ? `claude:hook:permission:${sessionId}:${toolName}` : `claude:hook:question:${sessionId}`,
            }),
        });
    },
}));

// Claude Code hook installation in ~/.claude/settings.json (protected)
app.use('/api/claude-hooks-settings', authenticateToken, parseAuthenticatedBody, createClaudeHooksSettingsRouter());

// Browser API Routes (protected)
app.use('/api/browser-use', authenticateToken, parseAuthenticatedBody, browserUseRoutes);

// Unified provider MCP routes (protected)
app.use('/api/providers', authenticateToken, parseAuthenticatedBody, providerRoutes);
// Sessions nested under another one, created from the sidebar (protected)
app.use('/api/nested-sessions', authenticateToken, parseAuthenticatedBody, createNestedSessionsRouter(nestedSessionsService));

// Tasks in the person's own Chrome: the settings' switch and the chat's Stop (protected)
app.use('/api/chrome-tasks', authenticateToken, parseAuthenticatedBody, createChromeTasksRouter(chromeTasksService));

// A session dropped on another project in the sidebar (protected)
app.use('/api/session-moves', authenticateToken, parseAuthenticatedBody, createSessionMovesRouter(sessionMoveService));

// Claude Code's installed mods, for the Mods tab (protected)
// Tokens in Code Mode and in classic mode, for the Claude usage tab (protected)
app.use('/api/code-mode-usage', authenticateToken, codeModeUsageRoutes);
app.use('/api/coda', authenticateToken, parseAuthenticatedBody, createCodaRouter(codaService));

app.use('/api/claude-mods', authenticateToken, parseAuthenticatedBody, createClaudeModsRoutes((sessionId, isTurnedOff) => {
    if (isTurnedOff) return endSessionTerminalWhenIdle(sessionId, isSessionBusy);
    cancelSessionTerminalEnd(sessionId);
    return { isWaiting: false };
}));

app.use('/api/scheduled-messages', authenticateToken, parseAuthenticatedBody, scheduledMessagesRoutes);

// Images a session's transcript names, for the chat's inline previews (protected)
app.use('/api/session-images', authenticateToken, createSessionImagesRouter());

// Agent API Routes (uses API key authentication)
app.use('/api/agent', parsePublicBody, agentRoutes);

app.use('/api/voice', authenticateToken, parseAuthenticatedBody, voiceRoutes);

// Serve public files (like api-docs.html)
app.use(express.static(path.join(APP_ROOT, 'public')));

// Static files served after API routes
// Add cache control: HTML files should not be cached, but assets can be cached
app.use(express.static(path.join(APP_ROOT, 'dist'), {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            // Prevent HTML caching to avoid service worker issues after builds
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        } else if (filePath.match(/\.(js|css|woff2?|ttf|eot|svg|png|jpg|jpeg|gif|ico)$/)) {
            // Cache static assets for 1 year (they have hashed names)
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
    }
}));

// API Routes (protected)
// /api/config endpoint removed - no longer needed
// Frontend now uses window.location for WebSocket URLs

// Chat uploads live under /api/assets (server/modules/assets), which stores
// images and general files in the global ~/.codecli/assets folder.

// Serve React app for all other routes (excluding static files)
app.get('*', (req, res) => {
    // Skip requests for static assets (files with extensions)
    if (path.extname(req.path)) {
        return res.status(404).send('Not found');
    }

    // Only serve index.html for HTML routes, not for static assets
    // Static assets should already be handled by express.static middleware above
    const indexPath = path.join(APP_ROOT, 'dist', 'index.html');

    // Check if dist/index.html exists (production build available)
    if (fs.existsSync(indexPath)) {
        // Set no-cache headers for HTML to prevent service worker issues
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.sendFile(indexPath);
    } else {
        // In development, redirect to Vite dev server only if dist doesn't exist
        const redirectHost = getConnectableHost(req.hostname);
        res.redirect(`${req.protocol}://${redirectHost}:${VITE_PORT}`);
    }
});

// global error middleware must be last
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
        params: err.params,
      },
    });
  }

  // body-parser rejects oversized or malformed bodies with a client-safe http-error.
  if (
    typeof err === 'object' && err !== null
    && 'expose' in err && err.expose === true
    && 'status' in err && typeof err.status === 'number' && err.status >= 400 && err.status < 500
    && 'type' in err && typeof err.type === 'string'
  ) {
    return res.status(err.status).json({
      success: false,
      error: {
        code: err.type === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST_BODY',
        message: err.type === 'entity.too.large' ? 'Request body is too large' : 'Request body could not be parsed',
      },
    });
  }

  console.error(err);

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    },
  });
});

const HOST = process.env.HOST || '0.0.0.0';
const DISPLAY_HOST = getConnectableHost(HOST);
const VITE_PORT = process.env.VITE_PORT || 5173;
const LOCAL_SERVER_MARKER_PATH = path.join(appDataDir(), 'local-server.json');

function getErrorCode(error: unknown): string | undefined {
    if (typeof error !== 'object' || error === null || !('code' in error)) {
        return undefined;
    }
    return String(error.code);
}

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function writeLocalServerMarker() {
    const marker = {
        pid: process.pid,
        host: HOST,
        port: Number.parseInt(String(SERVER_PORT), 10),
        url: `http://${DISPLAY_HOST}:${SERVER_PORT}`,
        installMode,
        appRoot: APP_ROOT,
        updatedAt: new Date().toISOString(),
    };

    await fsPromises.mkdir(path.dirname(LOCAL_SERVER_MARKER_PATH), { recursive: true });
    await fsPromises.writeFile(LOCAL_SERVER_MARKER_PATH, JSON.stringify(marker, null, 2), 'utf8');
}

async function removeLocalServerMarker() {
    try {
        const raw = await fsPromises.readFile(LOCAL_SERVER_MARKER_PATH, 'utf8');
        const marker = JSON.parse(raw);
        if (marker.pid && marker.pid !== process.pid) return;
    } catch (error) {
        if (getErrorCode(error) === 'ENOENT') return;
    }

    try {
        await fsPromises.unlink(LOCAL_SERVER_MARKER_PATH);
    } catch (error) {
        if (getErrorCode(error) !== 'ENOENT') {
            console.warn('[WARN] Could not remove local server marker:', getErrorMessage(error));
        }
    }
}

// Initialize database and start server
async function startServer() {
    try {
        // Initialize authentication database
        await initializeDatabase();

        // Configure Web Push (VAPID keys)
        configureWebPush();

        // Check if running in production mode (dist folder exists)
        const distIndexPath = path.join(APP_ROOT, 'dist', 'index.html');
        const isProduction = fs.existsSync(distIndexPath);

        // Log Claude implementation mode
        console.log(`${terminalTextStyles.info('[INFO]')} Using Claude Agents SDK for Claude integration`);
        console.log('');

        if (isProduction) {
            console.log(`${terminalTextStyles.info('[INFO]')} To run in production mode, go to http://${DISPLAY_HOST}:${SERVER_PORT}`);
        }

        console.log(`${terminalTextStyles.info('[INFO]')} To run in development mode with hot-module replacement, go to http://${DISPLAY_HOST}:${VITE_PORT}`);
   
        server.listen(SERVER_PORT, HOST, async () => {
            const appInstallPath = APP_ROOT;
            await writeClaudeHooksDescriptor(Number(SERVER_PORT)).catch((error) => {
                console.warn('[WARN] Could not write Claude hooks descriptor:', error.message);
            });
            // Hooks installed by an older CodeCLI get the events added since.
            await upgradeInstalledHooks().catch((error) => {
                console.warn('[WARN] Could not upgrade the Claude Code hooks:', error.message);
            });
            await writeLocalServerMarker().catch((error) => {
                console.warn('[WARN] Could not write local server marker:', error.message);
            });

            console.log('');
            console.log(terminalTextStyles.dim('═'.repeat(63)));
            console.log(`  ${terminalTextStyles.bright('CodeCLI Server - Ready')}`);
            console.log(terminalTextStyles.dim('═'.repeat(63)));
            console.log('');
            console.log(`${terminalTextStyles.info('[INFO]')} Server URL:  ${terminalTextStyles.bright('http://' + DISPLAY_HOST + ':' + SERVER_PORT)}`);
            console.log(`${terminalTextStyles.info('[INFO]')} Installed at: ${terminalTextStyles.dim(appInstallPath)}`);
            console.log(`${terminalTextStyles.tip('[TIP]')}  Run "codecli status" for full configuration details`);
            console.log('');

            // OpenCode turn servers a killed CodeCLI process left behind keep
            // running until stopped; this is the first chance to do so.
            void reapOrphanedOpenCodeServers()
                .then((count) => {
                    if (count > 0) {
                        console.log(`${terminalTextStyles.info('[INFO]')} Stopped ${count} OpenCode server(s) left running by an earlier CodeCLI process`);
                    }
                })
                .catch((error) => {
                    console.warn('[WARN] Could not check for leftover OpenCode servers:', getErrorMessage(error));
                });

            // Loopback, on any free port: the tunnel is told which. Without it the rest still works.
            tunnelServer.once('error', (error) => {
                console.warn('[WARN] Could not open the port of the Cloudflare tunnel:', error.message);
            });
            tunnelServer.listen(0, '127.0.0.1', () => {
                const address = tunnelServer.address();
                if (typeof address !== 'object' || address === null) return;
                cloudflareTunnel.service.startIfEnabled(address.port).catch((error: unknown) => {
                    console.warn('[WARN] Could not start the Cloudflare tunnel:', getErrorMessage(error));
                });
            });

            // Start watching the projects folder for changes
            await initializeSessionsWatcher();
            // Separate watcher: the sessions watcher deliberately ignores subagents/.
            await initializeSubagentsWatcher();
            // Sends anything that came due while the server was not running,
            // then keeps polling.
            initializeScheduledMessageDispatcher(providerRuntimeService);

            // Start server-side plugin processes for enabled plugins
            startEnabledPluginServers().catch(err => {
                console.error('[Plugins] Error during startup:', err.message);
            });
        });

        await closeSessionsWatcher();
        await closeSubagentsWatcher();
        closeScheduledMessageDispatcher();
        // Clean up plugin processes on shutdown
        const shutdownRuntimeServices = async () => {
            try {
                await cloudflareTunnel.service.stop();
            } catch (err) {
                console.error('[Cloudflare] Error stopping the tunnel during shutdown:', getErrorMessage(err));
            }
            try {
                await browserUseService.stopAllSessions();
            } catch (err) {
                console.error('[Browser] Error stopping sessions during shutdown:', getErrorMessage(err));
            }
            try {
                await chromeTasksService.stopAll();
            } catch (err) {
                console.error('[Chrome tasks] Error stopping tasks during shutdown:', getErrorMessage(err));
            }
            try {
                await stopAllPlugins();
            } catch (err) {
                console.error('[Plugins] Error stopping plugins during shutdown:', getErrorMessage(err));
            }
            try {
                await removeLocalServerMarker();
            } catch (err) {
                console.error('[Local Server] Error removing server marker during shutdown:', getErrorMessage(err));
            }
            // Hooks outside CodeCLI must not keep calling this port once it is gone.
            await removeClaudeHooksDescriptor(Number(SERVER_PORT));
            process.exit(0);
        };
        process.on('SIGTERM', () => void shutdownRuntimeServices());
        process.on('SIGINT', () => void shutdownRuntimeServices());
    } catch (error) {
        console.error('[ERROR] Failed to start server:', error);
        process.exit(1);
    }
}

startServer();
