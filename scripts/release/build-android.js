#!/usr/bin/env node
// Builds the signed Android app into release/android/CodeCLI-Android.apk.
// Usage: npm run android:apk
// The key and its passwords stay out of the repository, in ~/.codecli-signing/android.properties
// (or where CODECLI_ANDROID_SIGNING says): storeFile, storePassword, keyAlias, keyPassword.
// scripts/release/android-certificate.json holds {"sha256"}: the certificate's fingerprint, from `keytool -list`, in lowercase without colons.
// A phone takes an update only with the same key: without it everyone would have to install the app again.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const androidDir = path.join(rootDir, 'android');
const isWindows = process.platform === 'win32';

/** The APK that goes out with each release. Its name is part of the address in src/shared/constants.ts. */
export const ANDROID_APK = path.join(rootDir, 'release', 'android', 'CodeCLI-Android.apk');
/** The SHA-256 of our signing certificate, which is public. */
const CERTIFICATE = path.join(rootDir, 'scripts', 'release', 'android-certificate.json');

function findApkSigner() {
  const local = path.join(androidDir, 'local.properties');
  const fromLocal = fs.existsSync(local) ? /^sdk\.dir=(.+)$/m.exec(fs.readFileSync(local, 'utf8'))?.[1].trim().replace(/\\(.)/g, '$1') : undefined;
  const sdk = process.env.ANDROID_HOME || fromLocal;
  if (!sdk) throw new Error('Android SDK not found: set ANDROID_HOME.');
  const tools = path.join(sdk, 'build-tools');
  const newest = fs.readdirSync(tools).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
  return path.join(tools, newest, 'lib', 'apksigner.jar');
}

/** The SHA-256 of the certificate an APK is signed with; null when it has no valid signature. */
function readApkFingerprint(apk) {
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  const signer = findApkSigner();
  try {
    const output = execFileSync(java, ['-jar', signer, 'verify', '--print-certs', apk], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return /certificate SHA-256 digest: ([0-9a-f]{64})/.exec(output)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** What the app in this commit is made of: the same for the same contents, whatever the dates. */
function readSource() {
  return execFileSync('git', ['rev-parse', 'HEAD:android'], { cwd: rootDir, encoding: 'utf8' }).trim();
}

/** The APK's path, once it is there, made from this commit and signed with our key. Used here and by publish-desktop-release.js. */
export function checkAndroidApk({ apk = ANDROID_APK, certificate = CERTIFICATE, source = readSource(), readFingerprint = readApkFingerprint } = {}) {
  if (!fs.existsSync(certificate)) throw new Error(`Missing ${certificate}: the Android signing key has not been created yet.`);
  if (!fs.existsSync(apk)) throw new Error(`Missing ${apk}: run npm run android:apk first.`);
  const builtFrom = fs.existsSync(`${apk}.source`) ? fs.readFileSync(`${apk}.source`, 'utf8') : null;
  if (builtFrom !== source) throw new Error('The Android app changed after its APK was built: run npm run android:apk again.');
  if (readFingerprint(apk) !== JSON.parse(fs.readFileSync(certificate, 'utf8')).sha256) {
    throw new Error(`${apk} is not signed, or is signed with another key: the phones would refuse it as an update.`);
  }
  return apk;
}

function build() {
  const signing = process.env.CODECLI_ANDROID_SIGNING || path.join(os.homedir(), '.codecli-signing', 'android.properties');
  if (!fs.existsSync(signing)) throw new Error(`Missing ${signing}: it says where the Android signing key is.`);
  if (execFileSync('git', ['status', '--porcelain', '--', 'android'], { cwd: rootDir, encoding: 'utf8' }).trim()) throw new Error('Commit the changes in android/ first: the APK must match its source.');
  // A failed build must not leave an earlier app looking like this one.
  fs.rmSync(ANDROID_APK, { force: true });
  execFileSync(isWindows ? '.\\gradlew.bat' : './gradlew', ['testDebugUnitTest', 'assembleRelease', `-PsigningFile=${signing.replaceAll('\\', '/')}`], { cwd: androidDir, stdio: 'inherit', shell: isWindows });
  fs.mkdirSync(path.dirname(ANDROID_APK), { recursive: true });
  fs.copyFileSync(path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), ANDROID_APK);
  fs.writeFileSync(`${ANDROID_APK}.source`, readSource());
  console.log(`Ready: ${checkAndroidApk()}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) build();
