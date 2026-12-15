import assert from 'node:assert/strict';
import test from 'node:test';

import { withUserBinFolders } from '../user-bin-path.js';

test('Windows gets the folders of the installers after its own, once each', () => {
  const env = { APPDATA: 'E:\\Roaming', LOCALAPPDATA: 'E:\\Local' };
  const result = withUserBinFolders('C:\\Windows;c:\\users\\ann\\.local\\bin\\', { platform: 'win32', home: 'C:\\Users\\Ann', env });
  assert.equal(result, 'C:\\Windows;c:\\users\\ann\\.local\\bin\\;E:\\Roaming\\npm;E:\\Local\\Microsoft\\WinGet\\Links');
  assert.equal(withUserBinFolders(result, { platform: 'win32', home: 'C:\\Users\\Ann', env }), result);
});

test('macOS and Linux get theirs, also without a PATH', () => {
  assert.equal(withUserBinFolders('/usr/local/bin:/usr/bin', { platform: 'darwin', home: '/Users/ann' }), '/usr/local/bin:/usr/bin:/Users/ann/.local/bin:/opt/homebrew/bin');
  assert.equal(withUserBinFolders(undefined, { platform: 'linux', home: '/home/ann' }), '/home/ann/.local/bin:/opt/homebrew/bin:/usr/local/bin');
});
