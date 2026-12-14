import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { APP_ID, APP_NAME, appDataDir, DEFAULT_SERVER_PORT, legacyAppDataDir, readAppEnv } from '@/shared/app-identity.js';
import { claudeHooksDescriptorPath } from '@/modules/claude-hooks/claude-hooks.token.js';
import { getGlobalImageAssetsDir } from '@/shared/image-attachments.js';

test('app identity: CodeCLI, port 3011, data in ~/.codecli apart from CloudCLI\'s ~/.cloudcli', () => {
  assert.equal(APP_NAME, 'CodeCLI');
  assert.equal(APP_ID, 'codecli');
  assert.equal(DEFAULT_SERVER_PORT, 3011);
  assert.equal(appDataDir('/home/u'), path.join('/home/u', '.codecli'));
  assert.equal(legacyAppDataDir('/home/u'), path.join('/home/u', '.cloudcli'));
  assert.equal(path.dirname(claudeHooksDescriptorPath()), appDataDir());
  assert.equal(path.dirname(getGlobalImageAssetsDir()), appDataDir());
});

test('app identity: a CODECLI_ setting wins, the CLOUDCLI_ name is the fallback', () => {
  assert.equal(readAppEnv('X', { CODECLI_X: 'new', CLOUDCLI_X: 'old' }), 'new');
  assert.equal(readAppEnv('X', { CLOUDCLI_X: 'old' }), 'old');
  assert.equal(readAppEnv('X', {}), undefined);
});
