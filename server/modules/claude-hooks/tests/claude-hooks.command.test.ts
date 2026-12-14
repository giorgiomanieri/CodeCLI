import assert from 'node:assert/strict';
import test from 'node:test';

import { buildHookCommand } from '../claude-hooks.installer.js';

const CLI = 'D:\\app\\dist-server\\server\\modules\\claude-hooks\\hook-cli.js';

test('hook command: plain Node runs the script with its own executable', () => {
  assert.equal(
    buildHookCommand({ execPath: 'C:\\nodejs\\node.exe', isElectron: false, nodeOnPath: null }, CLI),
    `"C:\\nodejs\\node.exe" "${CLI}" cloudcli-claude-hook`,
  );
});

test('hook command: under Electron it uses the node found on PATH, never the app executable', () => {
  assert.equal(
    buildHookCommand({ execPath: 'C:\\Apps\\CloudCLI.exe', isElectron: true, nodeOnPath: 'C:\\nodejs\\node.exe' }, CLI),
    `"C:\\nodejs\\node.exe" "${CLI}" cloudcli-claude-hook`,
  );
});

test('hook command: under Electron with no node on PATH it runs the app as Node', () => {
  assert.equal(
    buildHookCommand({ execPath: 'C:\\Apps\\CloudCLI.exe', isElectron: true, nodeOnPath: null }, CLI),
    `ELECTRON_RUN_AS_NODE=1 "C:\\Apps\\CloudCLI.exe" "${CLI}" cloudcli-claude-hook`,
  );
});
