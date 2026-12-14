import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const GUARD_URL = pathToFileURL(path.resolve('server/shared/stdio-guard.ts')).href;
const REPO_ROOT = path.resolve('.');

/**
 * The repro of the sweep: a parent starts a detached child with piped stdout/stderr, unrefs it
 * and exits, as the desktop app does when the server is kept on after quitting. The child keeps
 * logging into the closed pipes and records how it ended.
 */
async function runOrphanedLogger(withGuard: boolean): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stdio-guard-'));
  const status = path.join(dir, 'status.txt');
  const child = path.join(dir, 'child.ts');
  const parent = path.join(dir, 'parent.mjs');
  await fs.writeFile(child, [
    "import fs from 'node:fs';",
    withGuard ? `import { guardStdioAgainstBrokenPipe } from ${JSON.stringify(GUARD_URL)};` : '',
    withGuard ? 'guardStdioAgainstBrokenPipe();' : '',
    `const status = ${JSON.stringify(status)};`,
    "process.on('exit', (code) => fs.appendFileSync(status, 'exit ' + code + '\\n'));",
    'let beats = 0;',
    'const timer = setInterval(() => {',
    "  console.log('beat ' + beats);",
    "  console.error('beat ' + beats);",
    '  beats += 1;',
    "  if (beats >= 40) { clearInterval(timer); fs.appendFileSync(status, 'done\\n'); process.exit(0); }",
    '}, 50);',
  ].join('\n'));
  await fs.writeFile(parent, [
    "import { spawn } from 'node:child_process';",
    `const child = spawn(process.execPath, ['--import', 'tsx', ${JSON.stringify(child)}], {`,
    `  cwd: ${JSON.stringify(REPO_ROOT)}, detached: true, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,`,
    '});',
    "child.stdout.once('data', () => { child.unref(); process.exit(0); });",
  ].join('\n'));
  try {
    await new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, [parent], { stdio: 'ignore' });
      p.once('error', reject);
      p.once('exit', () => resolve());
    });
    const deadline = Date.now() + 20_000;
    for (;;) {
      const text = await fs.readFile(status, 'utf8').catch(() => '');
      if (text.includes('exit ')) return text.trim();
      if (Date.now() > deadline) return 'timeout';
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

test('without the guard, a server logging into the closed pipes of a quit app dies', async () => {
  const result = await runOrphanedLogger(false);
  assert.ok(!result.includes('done'), result);
});

test('with the guard, closed stdout/stderr pipes never kill the server', async () => {
  const result = await runOrphanedLogger(true);
  assert.equal(result, 'done\nexit 0');
});
