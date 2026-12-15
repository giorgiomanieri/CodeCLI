import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, test, vi } from 'vitest';

import { useVersionCheck } from '@/shared/hooks/useVersionCheck';

afterEach(() => vi.unstubAllGlobals());

// Updates are the desktop app's own job (electron/appUpdater.js): the interface never asks GitHub.
test('the version hook asks only the local server, never GitHub', async () => {
  const fetchSpy = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ status: 'ok', installMode: 'git', version: '0.0.0-test' })));
  vi.stubGlobal('fetch', fetchSpy);

  const { result } = renderHook(() => useVersionCheck());

  await waitFor(() => assert.equal(fetchSpy.mock.calls.length >= 1, true));
  assert.deepEqual(fetchSpy.mock.calls.map((call) => String(call[0])), ['/health']);
  assert.equal(result.current.updateAvailable, false);
  assert.equal(result.current.latestVersion, null);
});

test('no UI source queries api.github.com', () => {
  const walk = (directory: string): string[] => fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'tests' ? [] : walk(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
  const offenders = walk(path.join(process.cwd(), 'src')).filter((file) => fs.readFileSync(file, 'utf8').includes('api.github.com'));
  assert.deepEqual(offenders.map((file) => path.relative(process.cwd(), file)), []);
});
