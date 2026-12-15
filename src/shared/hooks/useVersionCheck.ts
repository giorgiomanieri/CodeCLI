import { useState, useEffect } from 'react';

import { APP_VERSION } from '@/shared/constants';
import type { InstallMode, ReleaseInfo } from '@/shared/types';

/**
 * Compares the numeric `major.minor.patch` cores of two version strings.
 * A pre-release or build suffix (`1.37.11-coagent.12`, `1.38.0+sha`) is
 * ignored: a fork build or a local pre-release of the same core is not older
 * than that release. Parsing the suffix into a part used to turn `11-coagent`
 * into NaN, read as 0, so every suffixed build looked out of date.
 * @returns positive if v1 > v2, negative if v1 < v2, 0 if equal
 */
export const compareVersions = (v1: string, v2: string) => {
  const core = (version: string) => version
    .trim()
    .replace(/^v/i, '')
    .split(/[-+]/, 1)[0]
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const parts1 = core(v1);
  const parts2 = core(v2);

  for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
    const p1 = parts1[i] || 0;
    const p2 = parts2[i] || 0;
    if (p1 !== p2) return p1 - p2;
  }
  return 0;
};


/**
 * The version this copy runs and whether the server still runs an older build.
 * No release server is asked here: the installed desktop app looks for updates on its
 * own (electron/appUpdater.js), and a checkout is updated with git.
 */
export const useVersionCheck = () => {
  const updateAvailable = false;
  const latestVersion: string | null = null;
  const releaseInfo: ReleaseInfo | null = null;
  const [installMode, setInstallMode] = useState<InstallMode>('git');
  const [runningVersion, setRunningVersion] = useState<string | null>(null);
  const [restartRequired, setRestartRequired] = useState(false);

  useEffect(() => {
    const fetchHealth = async () => {
      try {
        const response = await fetch('/health');
        const data = await response.json();
        if (data.installMode === 'npm' || data.installMode === 'git') {
          setInstallMode(data.installMode);
        }
        // `data.version` is the version the server process is actually running.
        // This module's `version` is baked into the frontend bundle at build
        // time, so it reflects the installed (on-disk) package. If they differ,
        // the package was updated but the server process was not restarted, and
        // DB-backed actions may silently fail until it is.
        if (typeof data.version === 'string' && data.version.length > 0) {
          setRunningVersion(data.version);
          setRestartRequired(data.version !== APP_VERSION);
        }
      } catch {
        // Default to git / no restart hint on error
      }
    };
    fetchHealth();
  }, []);

  return { updateAvailable, latestVersion, currentVersion: APP_VERSION, releaseInfo, installMode, runningVersion, restartRequired };
};
