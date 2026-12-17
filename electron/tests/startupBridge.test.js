import assert from 'node:assert/strict';
import test from 'node:test';

import { createStartupBridge, isLocalAppSender } from '../startup/startupBridge.js';

const from = (url) => ({ senderFrame: url === null ? null : { url } });

test('another origin cannot change the startup setting', () => {
  let isEnabled = false;
  const bridge = createStartupBridge({ get: () => isEnabled, set: (next) => { isEnabled = next; } });
  for (const url of ['https://codecli.example.it/', 'http://192.168.1.5:3001/', 'http://localhost.evil.it/', 'file:///x/index.html', '', null]) {
    assert.equal(bridge.set(from(url), true), false);
    assert.equal(isEnabled, false);
  }
  assert.equal(bridge.set(from('http://127.0.0.1:3001/settings'), true), true);
  assert.equal(bridge.get(from('http://localhost:3001/')), true);
  assert.equal(bridge.get(from('https://codecli.example.it/')), false);
  // Only a plain yes or no changes it.
  assert.equal(bridge.set(from('http://127.0.0.1:3001/'), 'false'), true);
});

test('only the local page counts as the app', () => {
  assert.equal(isLocalAppSender(from('http://127.0.0.1:3001/')), true);
  assert.equal(isLocalAppSender(from('https://127.0.0.1:3001/')), false);
});
