import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// The app's own folder holds a package.json whose dependency tree npm cannot
// resolve again in an installed copy: the runtime must go to the data folder.
test('installs Playwright in the data folder, not in the folder the server runs in', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codecli-browser-install-'));
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(home);
  fs.mkdirSync(bin);

  // Stands for npm: writes down where it ran and, on `install`, leaves a package there.
  const fakeNpm = path.join(root, 'fake-npm.cjs');
  fs.writeFileSync(fakeNpm, `
    const fs = require('node:fs');
    const path = require('node:path');
    fs.appendFileSync(${JSON.stringify(path.join(root, 'calls.txt'))}, process.cwd() + '\\n');
    if (process.argv[2] === 'install') {
      const target = path.join(process.cwd(), 'node_modules', 'playwright');
      fs.mkdirSync(target, { recursive: true });
      fs.writeFileSync(path.join(target, 'index.js'), 'module.exports = { chromium: { executablePath: () => process.execPath } };');
    }
  `);
  fs.writeFileSync(path.join(bin, 'npm.cmd'), `@"${process.execPath}" "${fakeNpm}" %*\r\n`);
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\nexec "${process.execPath}" "${fakeNpm}" "$@"\n`, { mode: 0o755 });

  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, DATABASE_PATH: process.env.DATABASE_PATH, [pathKey]: process.env[pathKey] };
  Object.assign(process.env, {
    HOME: home,
    USERPROFILE: home,
    DATABASE_PATH: path.join(home, 'auth.db'),
    [pathKey]: `${bin}${path.delimiter}${process.env[pathKey] ?? ''}`,
  });

  try {
    // Imported here: the module reads the home folder as it loads.
    const { browserUseService } = await import('@/modules/browser-use/browser-use.service.js');
    const result = await browserUseService.installRuntime();

    assert.equal(result.success, true, result.message);
    const folders = [...new Set(fs.readFileSync(path.join(root, 'calls.txt'), 'utf8').trim().split('\n'))];
    assert.deepEqual(folders.map((folder) => fs.realpathSync(folder)), [fs.realpathSync(path.join(home, '.codecli', 'browser-use', 'runtime'))]);
    assert.equal(result.status.playwrightInstalled, true);
    assert.equal(result.status.chromiumInstalled, true);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
