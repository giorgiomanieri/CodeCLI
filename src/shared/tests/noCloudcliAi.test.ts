import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { test } from 'vitest';

// CodeCLI is local only: the UI links to no cloudcli.ai page (hosted, Pro, docs, dashboard).
function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(tsx?|json|html|js)$/.test(entry.name) ? [full] : [];
  });
}

test('no cloudcli.ai link or text in the UI sources', () => {
  const root = process.cwd();
  const files = [...sourceFiles(path.join(root, 'src')), ...sourceFiles(path.join(root, 'public')), path.join(root, 'index.html')]
    .filter((file) => !file.includes(`${path.sep}tests${path.sep}`));
  const offenders = files.filter((file) => /cloudcli\.ai/i.test(fs.readFileSync(file, 'utf8')));
  assert.deepEqual(offenders.map((file) => path.relative(root, file)), []);
});
