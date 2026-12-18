import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { t } from './i18n.js';

/**
 * Updates of the installed Windows app: the latest GitHub release is compared with this version,
 * and after the person agrees its installer is downloaded, checked and started. The installer
 * closes the app and its server, replaces them and opens the app again.
 */

const REPOSITORY = 'giorgiomanieri/CodeCLI';
const LATEST_RELEASE_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const DOWNLOAD_PREFIX = `https://github.com/${REPOSITORY}/releases/download/`;
const CHECK_TIMEOUT_MS = 10_000;
const STALLED_DOWNLOAD_MS = 60_000;
const MAX_NOTES_LENGTH = 700;

/** Whether `candidate` is a later major.minor.patch than `current`; suffixes do not count. */
export function isNewerVersion(candidate, current) {
  const core = (version) => version.replace(/^v/i, '').split(/[-+]/, 1)[0].split('.').map((part) => Number.parseInt(part, 10) || 0);
  const next = core(candidate);
  const own = core(current);
  for (let index = 0; index < 3; index += 1) {
    const difference = (next[index] || 0) - (own[index] || 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** The update in GitHub's answer, or null when it is not newer or has no installer that can be verified. */
export function readRelease(release, currentVersion) {
  const version = String(release?.tag_name || '').replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+$/.test(version) || !isNewerVersion(version, currentVersion)) return null;
  const fileName = `CodeCLI-Setup-${version}.exe`;
  const asset = (release.assets || []).find((candidate) => candidate.name === fileName);
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '')?.[1];
  if (!sha256 || !asset.browser_download_url?.startsWith(DOWNLOAD_PREFIX)) return null;
  return { version, fileName, url: asset.browser_download_url, sha256, size: asset.size, notes: readNotes(release.body) };
}

/** The release notes as the plain text a system dialog can show. */
function readNotes(body) {
  const text = String(body || '')
    .replace(/\r/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^[ \t]*[*-][ \t]+/gm, '• ')
    .replace(/\*\*|`/g, '')
    .trim();
  return text.length > MAX_NOTES_LENGTH ? `${text.slice(0, MAX_NOTES_LENGTH).trimEnd()}…` : text;
}

/** The newer release, or null without one. Rejects when GitHub cannot be asked. */
export async function fetchUpdate(currentVersion, fetchImpl = fetch) {
  const response = await fetchImpl(LATEST_RELEASE_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'CodeCLI' },
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  });
  // Nothing published yet.
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub: HTTP ${response.status}`);
  return readRelease(await response.json(), currentVersion);
}

async function hashFile(filePath) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest('hex');
}

/** Downloads the installer into `directory` and returns its path. One already there and intact is used again. */
export async function downloadUpdate(update, directory, { fetchImpl = fetch, onProgress = () => {} } = {}) {
  const target = path.join(directory, update.fileName);
  if (fs.existsSync(target) && await hashFile(target) === update.sha256) return target;

  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
  const controller = new AbortController();
  let stalled = null;
  const keepAlive = () => {
    clearTimeout(stalled);
    stalled = setTimeout(() => controller.abort(new Error(t('updateStalled'))), STALLED_DOWNLOAD_MS);
  };
  const partial = `${target}.part`;
  try {
    keepAlive();
    const response = await fetchImpl(update.url, { headers: { 'User-Agent': 'CodeCLI' }, signal: controller.signal });
    if (!response.ok || !response.body) throw new Error(`GitHub: HTTP ${response.status}`);
    const hash = createHash('sha256');
    let received = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _encoding, done) {
        keepAlive();
        hash.update(chunk);
        received += chunk.length;
        onProgress(update.size ? Math.min(received / update.size, 1) : 0);
        done(null, chunk);
      },
    }), fs.createWriteStream(partial));
    if (hash.digest('hex') !== update.sha256) throw new Error(t('updateDamaged'));
    fs.renameSync(partial, target);
    return target;
  } catch (error) {
    fs.rmSync(partial, { force: true });
    throw error;
  } finally {
    clearTimeout(stalled);
  }
}

/** Starts the installer on its own, so that it outlives the app it replaces. */
function startInstaller(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn(filePath, ['--updated'], { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

export class AppUpdater {
  /**
   * ask({ message, detail, buttons }) resolves the index of the button pressed, the last one when
   * the dialog is closed. confirmClosing() asks about agents still at work.
   */
  constructor({ currentVersion, directory, settingsPath, ask, isWindowVisible, confirmClosing, quit, onChange = () => {}, onProgress = () => {}, fetchImpl = fetch, launch = startInstaller }) {
    Object.assign(this, { currentVersion, directory, settingsPath, ask, isWindowVisible, confirmClosing, quit, onChange, onProgress, fetchImpl, launch });
    this.update = null;
    this.isBusy = false;
    // 0 to 1 while the installer is downloaded, null otherwise.
    this.progress = null;
    this.hasOffered = false;
  }

  /** For the tray and the sidebar: the version to install, and whether a check or a download is under way. */
  getState() {
    return { version: this.update?.version || null, isBusy: this.isBusy, currentVersion: this.currentVersion, progress: this.progress };
  }

  /** While the app stays open: only marks the update in the tray and the sidebar, without a question. */
  async checkQuietly() {
    if (this.isBusy) return;
    try {
      const update = await fetchUpdate(this.currentVersion, this.fetchImpl);
      if (this.isBusy) return;
      this.update = update;
      this.onChange();
    } catch (error) {
      console.error('[Updates] check failed:', error?.message || error);
    }
  }

  reportProgress(progress) {
    this.onProgress(progress);
    // Told once per point: a download has thousands of chunks.
    const next = progress < 0 ? null : Math.round(progress * 100) / 100;
    if (next === this.progress) return;
    this.progress = next;
    this.onChange();
  }

  readSkippedVersion() {
    try {
      return JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')).skippedVersion || null;
    } catch {
      return null;
    }
  }

  /**
   * At startup, before the server: asks also when the app started hidden with Windows (the question
   * then stands on its own, without the window). Says nothing when there is no update, GitHub is out
   * of reach or the version was skipped.
   */
  async checkAtStartup() {
    try {
      this.update = await fetchUpdate(this.currentVersion, this.fetchImpl);
    } catch (error) {
      console.error('[Updates] check failed:', error?.message || error);
      return;
    }
    if (!this.update) {
      fs.rmSync(this.directory, { recursive: true, force: true, maxRetries: 3 });
      return;
    }
    this.onChange();
    if (this.isBusy || this.readSkippedVersion() === this.update.version) return;
    await this.offer();
  }

  /** The question, once per run, when the window is opened: for an update found while the app was in the tray. */
  async offerWhenVisible() {
    if (!this.update || this.hasOffered || this.isBusy || !this.isWindowVisible()) return;
    if (this.readSkippedVersion() === this.update.version) return;
    await this.offer();
  }

  /** From the tray: always answers, also for a version skipped before. */
  async checkNow() {
    if (this.isBusy) return;
    this.setBusy(true);
    try {
      this.update = await fetchUpdate(this.currentVersion, this.fetchImpl);
    } finally {
      this.setBusy(false);
    }
    if (this.update) await this.offer();
    else await this.ask({ message: t('upToDate', { version: this.currentVersion }), detail: '', buttons: [t('ok')] });
  }

  async offer() {
    this.hasOffered = true;
    const { update } = this;
    const answer = await this.ask({
      message: t('updateAvailable', { version: update.version }),
      detail: [t('updateDetail', { current: this.currentVersion, size: Math.round(update.size / 1e6) }), update.notes].filter(Boolean).join('\n\n'),
      buttons: [t('updateNow'), t('updateSkip'), t('updateLater')],
    });
    if (answer === 1) fs.writeFileSync(this.settingsPath, JSON.stringify({ skippedVersion: update.version }), 'utf8');
    if (answer === 0) await this.install(update);
  }

  async install(update) {
    if (this.isBusy) return;
    this.setBusy(true);
    try {
      const installer = await downloadUpdate(update, this.directory, { fetchImpl: this.fetchImpl, onProgress: (progress) => this.reportProgress(progress) });
      this.reportProgress(-1);
      if (!(await this.confirmClosing())) return;
      await this.launch(installer);
      this.quit();
    } finally {
      this.reportProgress(-1);
      this.setBusy(false);
    }
  }

  setBusy(isBusy) {
    this.isBusy = isBusy;
    this.onChange();
  }
}
