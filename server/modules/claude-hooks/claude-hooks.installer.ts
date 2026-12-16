import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { findApplicationRoot, getModuleDirectory, resolveClaudeUserSettingsPath } from '@/shared/utils.js';

/** Substring that identifies the hook entries this app wrote. */
export const HOOK_MARKER = 'codecli-claude-hook';
/** The marker this app used before the rename to CodeCLI (and CloudCLI still uses). */
const LEGACY_HOOK_MARKER = 'cloudcli-claude-hook';

// The tool-activity events only report which tool runs to the chat's status
// line: `async` lets Claude Code run them in the background, so they never
// hold the tool or the turn (hook-cli also gives up after 1 s).
const HOOK_EVENTS: ReadonlyArray<{ event: string; timeout: number; async?: true }> = [
  { event: 'Notification', timeout: 10 },
  // A day: a question asked while the person is away still waits for the chat
  // (hook-cli gives up 10 s earlier and the chat says the question expired).
  { event: 'PermissionRequest', timeout: 86_400 },
  { event: 'UserPromptSubmit', timeout: 5, async: true },
  { event: 'PreToolUse', timeout: 5, async: true },
  { event: 'PostToolUse', timeout: 5, async: true },
  { event: 'PostToolUseFailure', timeout: 5, async: true },
  { event: 'Stop', timeout: 5, async: true },
  { event: 'StopFailure', timeout: 5, async: true },
  { event: 'SessionEnd', timeout: 5, async: true },
  // Right after /clear, with the new id: the chat follows the cleared conversation at once.
  { event: 'SessionStart', timeout: 5, async: true },
];

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Absolute path of the compiled hook script (dist-server/server/modules/claude-hooks/hook-cli.js). */
export function resolveHookCliPath(): string {
  const appRoot = findApplicationRoot(getModuleDirectory(import.meta.url));
  return path.join(appRoot, 'dist-server', 'server', 'modules', 'claude-hooks', 'hook-cli.js');
}

export type HookRuntime = { execPath: string; isElectron: boolean; nodeOnPath: string | null };

/**
 * The command Claude Code runs. Under the desktop app the server's executable is
 * the Electron app itself, which would open a window instead of running the
 * script: use the node on PATH, or failing that run the app as Node.
 */
export function buildHookCommand(runtime: HookRuntime, hookCliPath: string): string {
  if (!runtime.isElectron) {
    return `"${runtime.execPath}" "${hookCliPath}" ${HOOK_MARKER}`;
  }
  if (runtime.nodeOnPath) {
    return `"${runtime.nodeOnPath}" "${hookCliPath}" ${HOOK_MARKER}`;
  }
  return `ELECTRON_RUN_AS_NODE=1 "${runtime.execPath}" "${hookCliPath}" ${HOOK_MARKER}`;
}

function findNodeOnPath(): string | null {
  const names = process.platform === 'win32' ? ['node.exe'] : ['node'];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (dir && existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function buildCommand(hookCliPath: string): string {
  const isElectron = Boolean(process.versions.electron);
  return buildHookCommand(
    { execPath: process.execPath, isElectron, nodeOnPath: isElectron ? findNodeOnPath() : null },
    hookCliPath,
  );
}

function isOurEntry(entry: unknown): boolean {
  if (!isObject(entry) || !Array.isArray(entry.hooks)) {
    return false;
  }
  return entry.hooks.some((hook) => isObject(hook) && typeof hook.command === 'string' && hook.command.includes(HOOK_MARKER));
}

/** Reads the settings file. A missing file is an empty object; anything unparsable is refused. */
async function readSettings(settingsPath: string): Promise<{ settings: JsonObject; existed: boolean }> {
  let raw: string;
  try {
    raw = await readFile(settingsPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { settings: {}, existed: false };
    }
    throw error;
  }
  if (raw.trim() === '') {
    return { settings: {}, existed: true };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${settingsPath} is not valid JSON (comments are not supported); fix it and try again. Nothing was changed.`);
  }
  if (!isObject(parsed)) {
    throw new Error(`${settingsPath} is not a JSON object. Nothing was changed.`);
  }
  return { settings: parsed, existed: true };
}

async function writeSettings(settingsPath: string, settings: JsonObject, existed: boolean): Promise<void> {
  await mkdir(path.dirname(settingsPath), { recursive: true });
  const backupPath = `${settingsPath}.codecli-bak`;
  if (existed) {
    // First modification only: copyFile with COPYFILE_EXCL fails when the backup already exists.
    await copyFile(settingsPath, backupPath, 1).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    });
  }
  const tempPath = `${settingsPath}.codecli-tmp-${process.pid}`;
  try {
    await writeFile(tempPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
    await rename(tempPath, settingsPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

function hooksOf(settings: JsonObject): JsonObject {
  return isObject(settings.hooks) ? settings.hooks : {};
}

export async function getHookStatus(settingsPath: string = resolveClaudeUserSettingsPath()): Promise<{ installed: boolean }> {
  let settings: JsonObject;
  try {
    ({ settings } = await readSettings(settingsPath));
  } catch {
    return { installed: false };
  }
  const hooks = hooksOf(settings);
  const installed = HOOK_EVENTS.every(({ event }) => Array.isArray(hooks[event]) && (hooks[event] as unknown[]).some(isOurEntry));
  return { installed };
}

export async function installHooks(
  settingsPath: string = resolveClaudeUserSettingsPath(),
  options: { hookCliPath?: string } = {},
): Promise<void> {
  const { settings, existed } = await readSettings(settingsPath);
  const command = buildCommand(options.hookCliPath ?? resolveHookCliPath());
  const hooks = { ...hooksOf(settings) };
  for (const { event, timeout, async } of HOOK_EVENTS) {
    const others = Array.isArray(hooks[event]) ? (hooks[event] as unknown[]).filter((entry) => !isOurEntry(entry)) : [];
    hooks[event] = [...others, { matcher: '*', hooks: [{ type: 'command', command, timeout, ...(async ? { async } : {}) }] }];
  }
  await writeSettings(settingsPath, { ...settings, hooks }, existed);
}

/**
 * Run at server start: an installation made by an older CodeCLI has our
 * entries for some events but not for the ones added since (the tool-activity
 * hooks). Reinstalling gives it every event. Nothing is written when the hooks
 * are complete, were never installed or were removed, or the file is not
 * readable JSON. True when the settings were rewritten.
 */
export async function upgradeInstalledHooks(
  settingsPath: string = resolveClaudeUserSettingsPath(),
  options: { hookCliPath?: string; fileExists?: (file: string) => boolean } = {},
): Promise<boolean> {
  let settings: JsonObject;
  let existed: boolean;
  try {
    ({ settings, existed } = await readSettings(settingsPath));
  } catch {
    return false;
  }
  const hookCliPath = options.hookCliPath ?? resolveHookCliPath();
  if (await migrateLegacyEntries(settingsPath, settings, existed, hookCliPath, options.fileExists ?? existsSync)) {
    return true;
  }
  const hooks = hooksOf(settings);
  const hasOurs = ({ event }: { event: string }) => Array.isArray(hooks[event]) && (hooks[event] as unknown[]).some(isOurEntry);
  // An older install whose timeout differs (PermissionRequest used to wait 600 s).
  const hasCurrentTimeout = ({ event, timeout }: { event: string; timeout: number }) =>
    (hooks[event] as unknown[]).filter(isOurEntry).every((entry) =>
      isObject(entry) && Array.isArray(entry.hooks) && entry.hooks.every((hook) => !isObject(hook) || hook.timeout === timeout));
  if (!HOOK_EVENTS.some(hasOurs) || (HOOK_EVENTS.every(hasOurs) && HOOK_EVENTS.every(hasCurrentTimeout))) {
    return false;
  }
  await installHooks(settingsPath, { hookCliPath });
  return true;
}

/** Windows paths compare without case and with either slash. */
const normalizePath = (value: string) => value.replace(/\\/g, '/').toLowerCase();

/** An entry with the old marker that runs this app's own hook-cli: written by this app before the rename. */
function isOwnLegacyEntry(entry: unknown, hookCliPath: string): boolean {
  if (!isObject(entry) || !Array.isArray(entry.hooks)) {
    return false;
  }
  const ownScript = normalizePath(hookCliPath);
  return entry.hooks.some((hook) => isObject(hook)
    && typeof hook.command === 'string'
    && hook.command.includes(LEGACY_HOOK_MARKER)
    && normalizePath(hook.command).includes(ownScript));
}

/** Where every checkout keeps the compiled hook script, CodeCLI's and CloudCLI's alike. */
const HOOK_CLI_RELATIVE_PATH = 'dist-server/server/modules/claude-hooks/hook-cli.js';

/**
 * An entry of a checkout that was moved or deleted: marked by CodeCLI or CloudCLI, its
 * hook-cli.js (in the usual place of a checkout) is no longer there, so it fails every
 * time Claude Code runs it. One whose file exists is never dead.
 */
function isDeadMovedEntry(entry: unknown, hookCliPath: string, fileExists: (file: string) => boolean): boolean {
  if (!isObject(entry) || !Array.isArray(entry.hooks)) {
    return false;
  }
  const ownScript = normalizePath(hookCliPath);
  return entry.hooks.some((hook) => {
    if (!isObject(hook) || typeof hook.command !== 'string') return false;
    if (!hook.command.includes(HOOK_MARKER) && !hook.command.includes(LEGACY_HOOK_MARKER)) return false;
    const script = /"([^"]*hook-cli\.js)"/.exec(hook.command)?.[1];
    if (!script) return false;
    const normalized = normalizePath(script);
    return normalized !== ownScript && normalized.endsWith(HOOK_CLI_RELATIVE_PATH) && !fileExists(script);
  });
}

/**
 * One-time migration: the entries this app wrote as `cloudcli-claude-hook`
 * would run beside the new ones and every hook would fire twice. They are
 * replaced by CodeCLI's own entries; `cloudcli-claude-hook` entries that run
 * another install's script (CloudCLI, another copy of the app) stay.
 *
 * After a folder move the entries of the old path are dead (their hook-cli.js is
 * gone): they are removed, and when they were CodeCLI's own the hooks are
 * reinstalled with this checkout's path. True when the settings were rewritten.
 */
async function migrateLegacyEntries(
  settingsPath: string,
  settings: JsonObject,
  existed: boolean,
  hookCliPath: string,
  fileExists: (file: string) => boolean,
): Promise<boolean> {
  const hooks = { ...hooksOf(settings) };
  let found = false;
  let reinstall = false;
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue;
    const removed = entries.filter((entry) => isOwnLegacyEntry(entry, hookCliPath) || isDeadMovedEntry(entry, hookCliPath, fileExists));
    if (removed.length === 0) continue;
    found = true;
    if (removed.some((entry) => isOwnLegacyEntry(entry, hookCliPath) || isOurEntry(entry))) reinstall = true;
    const kept = entries.filter((entry) => !removed.includes(entry));
    if (kept.length > 0) hooks[event] = kept;
    else delete hooks[event];
  }
  if (!found) {
    return false;
  }
  await writeSettings(settingsPath, { ...settings, hooks }, existed);
  if (reinstall) await installHooks(settingsPath, { hookCliPath });
  return true;
}

export async function uninstallHooks(settingsPath: string = resolveClaudeUserSettingsPath()): Promise<void> {
  const { settings, existed } = await readSettings(settingsPath);
  if (!existed || !isObject(settings.hooks)) {
    return;
  }
  const hooks = { ...settings.hooks };
  let changed = false;
  for (const { event } of HOOK_EVENTS) {
    if (!Array.isArray(hooks[event])) {
      continue;
    }
    const kept = (hooks[event] as unknown[]).filter((entry) => !isOurEntry(entry));
    if (kept.length !== (hooks[event] as unknown[]).length) {
      changed = true;
      if (kept.length > 0) {
        hooks[event] = kept;
      } else {
        delete hooks[event];
      }
    }
  }
  if (!changed) {
    return;
  }
  const next = { ...settings };
  if (Object.keys(hooks).length > 0) {
    next.hooks = hooks;
  } else {
    delete next.hooks;
  }
  await writeSettings(settingsPath, next, existed);
}
