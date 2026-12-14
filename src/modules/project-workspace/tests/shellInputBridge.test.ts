import assert from 'node:assert/strict';

import { test } from 'vitest';

import { createShellInputBridge } from '@/modules/project-workspace/hooks/useShellInputBridge';

/**
 * The bridge is how the Shell tab's terminal connection lends its input to the
 * chat composer: the Shell attaches a sender while its socket is open, the
 * composer sends through it, and anything watching is told when it appears or
 * goes away.
 */

test('send returns false when nothing is attached', () => {
  const bridge = createShellInputBridge();

  assert.equal(bridge.send('x'), false);
  assert.equal(bridge.isReady(), false);
});

test('send forwards data to the attached sender and returns true', () => {
  const bridge = createShellInputBridge();
  const received: string[] = [];
  bridge.attach((data) => { received.push(data); return true; });

  assert.equal(bridge.send('ciao\r'), true);
  assert.deepEqual(received, ['ciao\r']);
  assert.equal(bridge.isReady(), true);
});

test('send reports a sender that could not write', () => {
  const bridge = createShellInputBridge();
  bridge.attach(() => false);

  assert.equal(bridge.send('x'), false);
});

test('detach makes the bridge not ready again', () => {
  const bridge = createShellInputBridge();
  const detach = bridge.attach(() => true);

  detach();

  assert.equal(bridge.isReady(), false);
  assert.equal(bridge.send('x'), false);
});

test('subscribe listeners are notified on attach and detach', () => {
  const bridge = createShellInputBridge();
  let notifications = 0;
  const unsubscribe = bridge.subscribe(() => { notifications += 1; });

  const detach = bridge.attach(() => true);
  detach();
  assert.equal(notifications, 2);

  unsubscribe();
  bridge.attach(() => true);
  assert.equal(notifications, 2);
});

test('a second attach replaces the first sender', () => {
  const bridge = createShellInputBridge();
  const first: string[] = [];
  const second: string[] = [];
  const detachFirst = bridge.attach((data) => { first.push(data); return true; });
  bridge.attach((data) => { second.push(data); return true; });

  bridge.send('x');
  // A stale detach from the replaced sender must not unplug the new one.
  detachFirst();

  assert.deepEqual(first, []);
  assert.deepEqual(second, ['x']);
  assert.equal(bridge.isReady(), true);
});


test('ensureReady resolves true at once when a terminal is attached', async () => {
  const bridge = createShellInputBridge();
  bridge.attach(() => true);

  assert.equal(await bridge.ensureReady(), true);
});

test('ensureReady asks the resume handler to reconnect and resolves when a terminal attaches', async () => {
  const bridge = createShellInputBridge();
  let resumeCalls = 0;
  bridge.setResumeHandler(() => {
    resumeCalls += 1;
    bridge.attach(() => true);
  });

  assert.equal(await bridge.ensureReady(), true);
  assert.equal(resumeCalls, 1);
});

test('ensureReady resolves false when no terminal attaches in time', async () => {
  const bridge = createShellInputBridge();
  bridge.setResumeHandler(() => undefined);

  assert.equal(await bridge.ensureReady(20), false);
});

test('deliver resolves what the deliverer reports and a refusal detaches the terminal', async () => {
  const bridge = createShellInputBridge();
  const outcomes = [true, false];
  const delivered: string[] = [];
  bridge.attach(() => true, async (data) => { delivered.push(data); return outcomes.shift() ?? false; });

  assert.equal(await bridge.deliver?.('one'), true);
  assert.equal(bridge.isReady(), true);
  assert.equal(await bridge.deliver?.('two'), false);
  assert.deepEqual(delivered, ['one', 'two']);
  assert.equal(bridge.isReady(), false, 'a refused write means the terminal is gone, even before its exit notice');
});

test('deliver without a deliverer falls back to the sender, and is false with nothing attached', async () => {
  const bridge = createShellInputBridge();
  assert.equal(await bridge.deliver?.('x'), false);
  bridge.attach(() => true);
  assert.equal(await bridge.deliver?.('x'), true);
});

test('deliverWithOutcome passes the terminal\'s answer on, and only a refusal detaches it', async () => {
  const bridge = createShellInputBridge();
  const outcomes = ['tui-dialog', 'unknown', 'delivered', 'refused'] as const;
  let next = 0;
  bridge.attach(() => true, async () => outcomes[next++]);

  assert.equal(await bridge.deliverWithOutcome!('a'), 'tui-dialog');
  assert.equal(bridge.isReady(), true, 'a dialog in the TUI: the terminal is alive');
  assert.equal(await bridge.deliverWithOutcome!('b'), 'unknown');
  assert.equal(bridge.isReady(), true, 'no answer in time: the same terminal is still there');
  assert.equal(await bridge.deliverWithOutcome!('c'), 'delivered');
  assert.equal(await bridge.deliverWithOutcome!('d'), 'refused');
  assert.equal(bridge.isReady(), false, 'refused: the terminal is gone');
});

test('deliverWithOutcome reads a boolean deliverer, and is not-sent with nothing attached', async () => {
  const bridge = createShellInputBridge();
  assert.equal(await bridge.deliverWithOutcome!('x'), 'not-sent');
  bridge.attach(() => true, async () => true);
  assert.equal(await bridge.deliverWithOutcome!('x'), 'delivered');
  assert.equal(await bridge.deliver!('x'), true);
});
