import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { createTunnelProcess } from '../cloudflare-tunnel.process.js';

const REGISTERED = 'INF Registered tunnel connection connIndex=0 connection=a ip=1.1.1.1\n';

function setup({ leftoverPid = null as number | null, isOwn = true } = {}) {
  const children: Array<EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; pid: number; kill: () => boolean }> = [];
  const waits: Array<{ run: () => void; ms: number; isCancelled: boolean }> = [];
  const killed: number[] = [];
  let pid = leftoverPid;
  const tunnel = createTunnelProcess({
    spawn: () => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 100 + children.length,
        kill: () => { queueMicrotask(() => child.emit('close', 0)); return true; },
      });
      children.push(child);
      return child;
    },
    schedule: (run, ms) => {
      const wait = { run, ms, isCancelled: false };
      waits.push(wait);
      return () => { wait.isCancelled = true; };
    },
    readPid: () => pid,
    savePid: (next) => { pid = next; },
    isOwnProcess: async () => isOwn,
    killPid: (target) => { killed.push(target); },
  });
  const fail = () => children.at(-1)?.emit('close', 1);
  return { tunnel, children, waits, killed, fail, savedPid: () => pid };
}

test('it restarts after 1, 2, 4 ... up to 60 seconds, and from 1 again once connected', async () => {
  const { tunnel, children, waits, fail } = setup();
  await tunnel.start('cloudflared', [], {});
  for (let count = 0; count < 8; count += 1) {
    fail();
    waits.at(-1)?.run();
  }
  assert.deepEqual(waits.map(({ ms }) => ms / 1000), [1, 2, 4, 8, 16, 32, 60, 60]);
  children.at(-1)?.stderr.emit('data', Buffer.from(REGISTERED));
  assert.equal(tunnel.getState(), 'connected');
  fail();
  assert.equal(waits.at(-1)?.ms, 1000);
  assert.equal(tunnel.getState(), 'connecting');
});

test('a lost connection shows as connecting until it is registered again', async () => {
  const { tunnel, children } = setup();
  await tunnel.start('cloudflared', [], {});
  const say = (line: string) => children[0].stderr.emit('data', Buffer.from(line));
  // A line can arrive in two pieces.
  say(REGISTERED.slice(0, 20));
  say(REGISTERED.slice(20));
  say('INF Registered tunnel connection connIndex=1 connection=b\n');
  say('INF Retrying connection in up to 4s connIndex=0\n');
  assert.equal(tunnel.getState(), 'connected');
  say('ERR Serve tunnel error error="timeout" connIndex=1\n');
  assert.equal(tunnel.getState(), 'connecting');
  say(REGISTERED);
  assert.equal(tunnel.getState(), 'connected');
});

test('stopping does not restart, not even while waiting to', async () => {
  const { tunnel, children, waits, fail, savedPid } = setup();
  await tunnel.start('cloudflared', [], {});
  assert.equal(savedPid(), 100);
  await tunnel.stop();
  assert.deepEqual([tunnel.getState(), savedPid()], ['stopped', null]);
  await tunnel.start('cloudflared', [], {});
  fail();
  await tunnel.stop();
  for (const wait of waits) if (!wait.isCancelled) wait.run();
  assert.equal(children.length, 2);
});

test('stopping wins over a start under way', async () => {
  const { tunnel, children } = setup();
  await tunnel.start('cloudflared', [], {});
  const starting = tunnel.start('cloudflared', [], {});
  await tunnel.stop();
  await starting;
  assert.deepEqual([children.length, tunnel.getState()], [1, 'stopped']);
});

test('a leftover process is ended only when it is ours', async () => {
  const ours = setup({ leftoverPid: 7 });
  await ours.tunnel.start('cloudflared', [], {});
  assert.deepEqual(ours.killed, [7]);
  const other = setup({ leftoverPid: 7, isOwn: false });
  await other.tunnel.start('cloudflared', [], {});
  assert.deepEqual(other.killed, []);
});
