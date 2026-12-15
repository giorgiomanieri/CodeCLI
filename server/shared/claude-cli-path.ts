import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_CLAUDE_COMMAND = 'claude';
const CLAUDE_SCRIPT_EXTENSIONS = new Set(['.cjs', '.js', '.jsx', '.mjs', '.ts', '.tsx']);
const CLAUDE_WRAPPER_SEGMENTS = ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'] as const;

export type ResolveClaudeCodeExecutablePathDependencies = {
  execFileSync?: typeof execFileSync;
  existsSync?: typeof fs.existsSync;
  platform?: NodeJS.Platform;
  readFileSync?: typeof fs.readFileSync;
};

function getPathApi(platform: NodeJS.Platform) {
  return platform === 'win32' ? path.win32 : path;
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function isPathLike(value: string): boolean {
  return value.includes('/') || value.includes('\\');
}

function resolveClaudeWrapperBinary(
  wrapperPath: string,
  deps: Required<ResolveClaudeCodeExecutablePathDependencies>,
): string | null {
  const pathApi = getPathApi(deps.platform);
  const directCandidate = pathApi.resolve(pathApi.dirname(wrapperPath), ...CLAUDE_WRAPPER_SEGMENTS);

  if (deps.existsSync(directCandidate)) {
    return directCandidate;
  }

  let content: string;
  try {
    content = deps.readFileSync(wrapperPath, 'utf8');
  } catch {
    return null;
  }

  const matches = content.matchAll(/["']([^"'\\\r\n]*claude\.exe)["']/gi);
  for (const match of matches) {
    const rawTarget = match[1]
      .replace(/^\$basedir[\\/]/i, '')
      .replace(/^%dp0%[\\/]/i, '')
      .replace(/^%~dp0[\\/]/i, '');
    const normalizedTarget = rawTarget.replace(/[\\/]/g, pathApi.sep);
    const candidate = pathApi.isAbsolute(normalizedTarget)
      ? normalizedTarget
      : pathApi.resolve(pathApi.dirname(wrapperPath), normalizedTarget);

    if (deps.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Windows has no PATH lookup to fall back on: the SDK spawns the path we hand
 * it with a raw `child_process.spawn`, which never consults PATH or PATHEXT.
 * A bare `claude` therefore fails with "native binary not found at claude"
 * even on a machine where the CLI is installed and on PATH, so an unresolved
 * default returns undefined and lets the SDK use its own bundled binary.
 */
function resolveWindowsClaudeExecutablePath(
  configuredPath: string,
  configuredExplicitly: boolean,
  deps: Required<ResolveClaudeCodeExecutablePathDependencies>,
): string | undefined {
  const pathApi = getPathApi(deps.platform);
  const extension = pathApi.extname(configuredPath).toLowerCase();
  const explicitPath = isPathLike(configuredPath) || pathApi.isAbsolute(configuredPath);
  // An explicit CLAUDE_CLI_PATH is the operator's call even when we cannot
  // verify it; only our own `claude` default defers to the SDK.
  const unresolved = configuredExplicitly ? configuredPath : undefined;

  if (CLAUDE_SCRIPT_EXTENSIONS.has(extension)) {
    return configuredPath;
  }

  if (explicitPath && extension === '.exe') {
    return configuredPath;
  }

  if (explicitPath) {
    return resolveClaudeWrapperBinary(configuredPath, deps) ?? unresolved;
  }

  try {
    const stdout = deps.execFileSync('where.exe', [configuredPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const candidates = stdout
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .filter(Boolean);

    for (const candidate of candidates) {
      if (pathApi.extname(candidate).toLowerCase() === '.exe') {
        return candidate;
      }
    }

    for (const candidate of candidates) {
      const resolved = resolveClaudeWrapperBinary(candidate, deps);
      if (resolved) {
        return resolved;
      }
    }
  } catch {
    return unresolved;
  }

  return unresolved;
}

/**
 * Resolves the Claude Code executable to hand the SDK.
 *
 * Returns undefined when no real executable could be found and the caller did
 * not configure one, which means "let the SDK pick its own bundled binary".
 */
export function resolveClaudeCodeExecutablePath(
  configuredPath: string | undefined = process.env.CLAUDE_CLI_PATH,
  dependencies: ResolveClaudeCodeExecutablePathDependencies = {},
): string | undefined {
  const deps: Required<ResolveClaudeCodeExecutablePathDependencies> = {
    execFileSync: dependencies.execFileSync ?? execFileSync,
    existsSync: dependencies.existsSync ?? fs.existsSync,
    platform: dependencies.platform ?? process.platform,
    readFileSync: dependencies.readFileSync ?? fs.readFileSync,
  };

  const configuredExplicitly = Boolean(stripWrappingQuotes(configuredPath || ''));
  const normalizedPath = stripWrappingQuotes(configuredPath || DEFAULT_CLAUDE_COMMAND);
  if (deps.platform !== 'win32') {
    return normalizedPath;
  }

  return resolveWindowsClaudeExecutablePath(normalizedPath, configuredExplicitly, deps);
}

/** Where Claude Code's installers put it, the most usual first: its own installer, npm, WinGet, Homebrew, bun, Volta, nvm. */
export function claudeInstallFolders(
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string[] {
  const inHome = [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local')];
  if (platform === 'win32') {
    const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return [
      ...inHome,
      path.join(roaming, 'npm'),
      path.join(local, 'Microsoft', 'WinGet', 'Links'),
      path.join(home, '.bun', 'bin'),
      path.join(local, 'pnpm'),
      path.join(local, 'Volta', 'bin'),
    ];
  }
  const nvm = path.join(env.NVM_DIR || path.join(home, '.nvm'), 'versions', 'node');
  let nodeVersions: string[] = [];
  try {
    nodeVersions = fs.readdirSync(nvm).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  } catch {
    // No nvm.
  }
  return [
    ...inHome,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    ...nodeVersions.map((version) => path.join(nvm, version, 'bin')),
  ];
}

/**
 * Makes `claude` start by name from this process and all it launches (chats,
 * terminals, plugin commands) on a computer where it is installed but not on
 * PATH: common on Windows after its installer, and on macOS for any app opened
 * from the Finder. The folder goes last, so nothing already found changes.
 * Returns that folder, or null when nothing was added.
 *
 * Called when the server starts, and whenever the app asks if Claude Code is
 * installed, so one installed meanwhile is found without a restart.
 */
export function ensureClaudeOnPath(
  env: NodeJS.ProcessEnv = process.env,
  folders: string[] = claudeInstallFolders(env),
): string | null {
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const hasClaude = (folder: string) => names.some((name) => fs.existsSync(path.join(folder, name)));
  const pathKey = Object.keys(env).find((key) => (process.platform === 'win32' ? /^path$/i.test(key) : key === 'PATH')) ?? 'PATH';
  const onPath = (env[pathKey] ?? '').split(path.delimiter).map(stripWrappingQuotes).filter(Boolean);
  if (onPath.some(hasClaude)) return null;
  const folder = folders.find(hasClaude);
  if (!folder) return null;
  env[pathKey] = [...onPath, folder].join(path.delimiter);
  return folder;
}

/**
 * Whether the SDK has its own Claude Code to run when none is installed. The Windows installer of
 * CodeCLI leaves it out. Used by Claude's auth provider to say if the CLI is missing.
 */
export function hasBundledClaudeCode(): boolean {
  try {
    const binary = process.platform === 'win32' ? 'claude.exe' : 'claude';
    const sdk = createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk');
    createRequire(sdk).resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/${binary}`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Set in the env of every Claude Code process CodeCLI starts through the SDK
 * (chat runs, side questions). The user's global hooks load there too, and the
 * CodeCLI hook (hook-cli.ts) must stand aside so the run's own canUseTool
 * answers its permission requests.
 */
export const SDK_RUN_ENV = 'CODECLI_SDK_RUN';
/** CloudCLI's marker: set as well, so CloudCLI's hooks, if installed, stand aside too. */
export const LEGACY_SDK_RUN_ENV = 'CLOUDCLI_SDK_RUN';

/** `env` with the SDK-run markers set; a host value cannot clear them. */
export function withSdkRunMarker(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...env, [SDK_RUN_ENV]: '1', [LEGACY_SDK_RUN_ENV]: '1' };
}

/** True inside an SDK run started by CodeCLI or by CloudCLI. */
export function isSdkRun(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env[SDK_RUN_ENV] || env[LEGACY_SDK_RUN_ENV]);
}
