import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { recoverRenderer } from '../rendererRecovery.js';

function page() {
  const contents = Object.assign(new EventEmitter(), { reloads: 0, isGone: false });
  contents.isDestroyed = () => contents.isGone;
  contents.reload = () => { contents.reloads += 1; };
  const delays = [];
  recoverRenderer(contents, { now: () => 0, schedule: (run, ms) => { delays.push(ms); run(); }, log: () => {} });
  return { contents, delays, die: (reason) => contents.emit('render-process-gone', {}, { reason, exitCode: 1 }) };
}

test('a page whose process died is reloaded, slowly when it keeps dying', () => {
  const { contents, delays, die } = page();
  for (const reason of ['oom', 'crashed', 'killed', 'oom']) die(reason);
  assert.equal(contents.reloads, 4);
  assert.deepEqual(delays, [1000, 1000, 1000, 30_000]);
});

test('a page closed on purpose or already destroyed is left alone', () => {
  const { contents, die } = page();
  die('clean-exit');
  contents.isGone = true;
  die('oom');
  assert.equal(contents.reloads, 0);
});
