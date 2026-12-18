import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';

import { createPhonesService } from '../phones.service.js';

import { createMemoryStore } from './fakes.js';

function setup(hostname: string | undefined = 'codecli.example.it') {
  const clock = { now: 1_000_000 };
  const { store, rows } = createMemoryStore();
  const service = createPhonesService({ store, now: () => clock.now, getHostname: async () => hostname });
  const pair = async () => {
    const { uri } = await service.createPairing(1);
    return new URL(uri).searchParams.get('code') ?? '';
  };
  return { clock, rows, service, pair };
}
const codeOf = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
const refused = codeOf('PHONE_CODE_INVALID');

test('the link names the address, and its code works once', async () => {
  const { service } = setup();
  const { uri, expiresAt } = await service.createPairing(1);
  assert.match(uri, /^codecli:\/\/pair\?host=codecli\.example\.it&code=[A-Za-z0-9_-]{22}$/);
  assert.equal(expiresAt, 1_000_000 + 5 * 60_000);
  const code = new URL(uri).searchParams.get('code');
  const { key, phoneId } = service.claim(code, '  Pixel 9 ', 'a');
  assert.equal(service.findByKey(key)?.id, phoneId);
  assert.equal(service.list(1)[0].name, 'Pixel 9');
  assert.throws(() => service.claim(code, 'x', 'a'), refused);
});

test('without an address there is nothing to pair with', async () => {
  const service = createPhonesService({ store: createMemoryStore().store, now: () => 0, getHostname: async () => undefined });
  await assert.rejects(service.createPairing(1), codeOf('PHONE_NO_ADDRESS'));
});

test('a code ends after five minutes', async () => {
  const { clock, service, pair } = setup();
  const code = await pair();
  clock.now += 5 * 60_000;
  assert.throws(() => service.claim(code, 'x', 'a'), refused);
});

test('a new code replaces the previous one', async () => {
  const { service, pair } = setup();
  const first = await pair();
  const second = await pair();
  assert.throws(() => service.claim(first, 'x', 'a'), refused);
  assert.ok(service.claim(second, 'x', 'a').key);
});

test('five wrong codes pause guessing, never the right code', async () => {
  const { clock, service, pair } = setup();
  const code = await pair();
  for (let count = 0; count < 5; count += 1) assert.throws(() => service.claim('wrong', 'x', 'a'), refused);
  assert.throws(() => service.claim('wrong', 'x', 'a'), codeOf('PHONE_TOO_MANY_ATTEMPTS'));
  assert.throws(() => service.claim('wrong', 'x', 'b'), refused);
  clock.now += 60_000;
  assert.throws(() => service.claim(undefined, 'x', 'a'), refused);
  for (let count = 0; count < 5; count += 1) assert.throws(() => service.claim('wrong', 'x', 'a'));
  // Someone else behind the same address must not keep the owner out.
  assert.ok(service.claim(code, 'x', 'a').key);
});

test('only the hash of the key is stored', async () => {
  const { rows, service, pair } = setup();
  const { key } = service.claim(await pair(), 'x', 'a');
  assert.equal(Buffer.from(key, 'base64url').length, 32);
  assert.ok(!JSON.stringify([...rows.values()]).includes(key));
  assert.equal(service.findByKey(`${key}x`), null);
  assert.equal(service.findByKey(''), null);
});

test('being seen is written once a minute at most', async () => {
  const { clock, rows, service, pair } = setup();
  const { key, phoneId } = service.claim(await pair(), 'x', 'a');
  service.findByKey(key);
  const first = rows.get(phoneId)?.last_seen_at;
  clock.now += 59_000;
  service.findByKey(key);
  assert.equal(rows.get(phoneId)?.last_seen_at, first);
  clock.now += 1_000;
  service.findByKey(key);
  assert.notEqual(rows.get(phoneId)?.last_seen_at, first);
});

test('disconnecting ends the key and closes the open sockets of that phone', async () => {
  const { service, pair } = setup();
  const first = service.claim(await pair(), 'x', 'a');
  const second = service.claim(await pair(), 'y', 'a');
  const closed: string[] = [];
  const socket = (name: string) => Object.assign(new EventEmitter(), { terminate: () => { closed.push(name); } });
  const gone = socket('gone');
  service.trackSocket(first.phoneId, gone);
  service.trackSocket(first.phoneId, socket('first'));
  service.trackSocket(second.phoneId, socket('second'));
  gone.emit('close');
  service.disconnect(first.phoneId);
  assert.deepEqual(closed, ['first']);
  assert.deepEqual([service.findByKey(first.key), service.exists(first.phoneId), service.exists(second.phoneId)], [null, false, true]);
});

test('removing the address ends every phone and the code on the screen', async () => {
  const { service, pair } = setup();
  const { key, phoneId } = service.claim(await pair(), 'x', 'a');
  const closed: string[] = [];
  service.trackSocket(phoneId, Object.assign(new EventEmitter(), { terminate: () => { closed.push('x'); } }));
  const code = await pair();
  service.disconnectAll();
  assert.deepEqual([service.findByKey(key), service.list(1), closed], [null, [], ['x']]);
  assert.throws(() => service.claim(code, 'x', 'a'), refused);
});

test('a push address outside Google is refused', async () => {
  const { service, pair } = setup();
  const { phoneId } = service.claim(await pair(), 'x', 'a');
  const keys = { p256dh: 'k', auth: 'a' };
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.it/x', 'https://127.0.0.1/x', 'https://a@evil.it/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x', 'nothing', undefined]) {
    assert.throws(() => service.savePush(phoneId, { endpoint, keys }), codeOf('PHONE_PUSH_INVALID'));
  }
  assert.throws(() => service.savePush(phoneId, { endpoint: 'https://fcm.googleapis.com/x' }), codeOf('PHONE_PUSH_INVALID'));
  service.savePush(phoneId, { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys });
  assert.equal(service.list(1)[0].hasNotifications, true);
});

test('a phone can take back a notification only when its app says so', async () => {
  const { service, pair, rows } = setup();
  const { phoneId } = service.claim(await pair(), 'x', 'a');
  const keys = { p256dh: 'k', auth: 'a' };
  service.savePush(phoneId, { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys });
  assert.equal(rows.get(phoneId)?.push_dismiss, 0);
  service.savePush(phoneId, { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys, canDismiss: 'yes' });
  assert.equal(rows.get(phoneId)?.push_dismiss, 0);
  service.savePush(phoneId, { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys, canDismiss: true });
  assert.equal(rows.get(phoneId)?.push_dismiss, 1);
});
