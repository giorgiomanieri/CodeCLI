import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createTunnelOwner } from '../cloudflare-tunnel.owner.js';

test('one server at a time owns the tunnel, and the next one can once it lets go', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codecli-owner-'));
  const first = createTunnelOwner(dataDir);
  const second = createTunnelOwner(dataDir);
  const elsewhere = createTunnelOwner(path.join(dataDir, 'other'));
  assert.deepEqual([await first.claim(), await first.claim(), await second.claim(), await elsewhere.claim()], [true, true, false, true]);
  await first.release();
  assert.equal(await second.claim(), true);
  await second.release();
  await elsewhere.release();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
