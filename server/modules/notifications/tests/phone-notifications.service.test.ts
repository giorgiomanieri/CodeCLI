import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach, mock } from 'node:test';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-notifications-'));
process.env.DATABASE_PATH = path.join(directory, 'auth.db');

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/one';
type Sent = { endpoint: string; body: { title: string; body: string; data: { sessionId: string | null } }; options: { urgency?: string; TTL?: number } };
const sent: Sent[] = [];
let refusal: number | null = null;
let userId = 0;
let database: typeof import('@/modules/database/index.js');
let notifications: typeof import('../index.js');
let phoneService: typeof import('../services/phone-notifications.service.js');

before(async () => {
  database = await import('@/modules/database/index.js');
  await database.initializeDatabase();
  const { default: webPush } = await import('web-push' as string) as { default: { sendNotification: unknown } };
  mock.method(webPush as { sendNotification: (...args: any[]) => unknown }, 'sendNotification', async (subscription: { endpoint: string }, body: string, options: Sent['options'] = {}) => {
    if (refusal) throw Object.assign(new Error('gone'), { statusCode: refusal });
    sent.push({ endpoint: subscription.endpoint, body: JSON.parse(body), options });
  });
  notifications = await import('../index.js');
  phoneService = await import('../services/phone-notifications.service.js');
  notifications.configureWebPush();
  userId = Number(database.userDb.createUser('owner', 'unused').id);
  database.pairedPhonesDb.create({ id: 'p1', userId, name: 'Pixel', keyHash: 'h' });
  database.pushSubscriptionsDb.saveSubscription(userId, 'https://browser.example/push', 'k', 'a');
});
beforeEach(() => {
  sent.length = 0;
  refusal = null;
  database.pairedPhonesDb.setPush('p1', { endpoint: ENDPOINT, p256dh: 'k', auth: 'a' });
  database.notificationPreferencesDb.updatePreferences(userId, { channels: { webPush: true } });
});
after(() => {
  database.closeConnection();
  fs.rmSync(directory, { recursive: true, force: true });
});

const notify = async (sessionId: string, { kind = 'action_required', code = 'question.asked', ...options }: { only?: string; except?: string; kind?: string; code?: string } = {}) => {
  const event = (notifications.createNotificationEvent as (event: object) => unknown)({ provider: 'claude', sessionId, kind, code, meta: {} });
  (notifications.notifyUserIfEnabled as (input: object) => void)({ userId, event, ...options });
  await new Promise((resolve) => { setTimeout(resolve, 20); });
};
const endpoints = () => sent.map(({ endpoint }) => endpoint).sort();

test('an event reaches the phones at once, with its session', async () => {
  await notify('s1', { only: 'phone' });
  assert.deepEqual(endpoints(), [ENDPOINT]);
  assert.deepEqual([sent[0].options.urgency, sent[0].options.TTL], ['high', 3600]);
  assert.equal(sent[0].body.data.sessionId, 's1');
  assert.equal(sent[0].body.body, 'Claude: Waiting for your answer');
});

test('a phone notification does not suppress the one for the others', async () => {
  await notify('s2', { only: 'phone' });
  await notify('s2', { except: 'phone' });
  assert.deepEqual(endpoints(), ['https://browser.example/push', ENDPOINT]);
  await notify('s2');
  assert.equal(sent.length, 2);
});

test('the event choices and the channel switch apply to the phone', async () => {
  database.notificationPreferencesDb.updatePreferences(userId, { channels: { webPush: true }, events: { actionRequired: false } });
  await notify('s3');
  database.notificationPreferencesDb.updatePreferences(userId, { channels: { webPush: true, phone: false } });
  await notify('s4');
  assert.deepEqual(endpoints(), ['https://browser.example/push']);
});

test('a phone rings only when an answer is needed', async () => {
  await notify('s7', { kind: 'stop', code: 'run.stopped' });
  await notify('s8', { kind: 'error', code: 'run.failed' });
  assert.deepEqual(endpoints(), ['https://browser.example/push', 'https://browser.example/push']);
});

test('a gone registration is dropped and the phone stays paired', async () => {
  refusal = 410;
  await notify('s5', { only: 'phone' });
  assert.equal(database.pairedPhonesDb.getById('p1')?.push_endpoint, null);
  database.pairedPhonesDb.setPush('p1', { endpoint: ENDPOINT, p256dh: 'k', auth: 'a' });
  refusal = 500;
  await notify('s6', { only: 'phone' });
  assert.equal(database.pairedPhonesDb.getById('p1')?.push_endpoint, ENDPOINT);
});

test('a session seen on the computer takes its notification back from a phone that can', async () => {
  database.pairedPhonesDb.setPush('p1', { endpoint: ENDPOINT, p256dh: 'k', auth: 'a', canDismiss: true });
  await notify('s10', { only: 'phone' });
  sent.length = 0;
  assert.equal(await phoneService.dismissPhoneNotifications({ userId, sessionId: 's10' }), true);
  assert.deepEqual(sent.map(({ endpoint, body, options }) => [endpoint, body, options.urgency]), [[ENDPOINT, { type: 'dismiss', data: { sessionId: 's10' } }, 'normal']]);
  // Once taken back, seeing the session again sends nothing.
  assert.equal(await phoneService.dismissPhoneNotifications({ userId, sessionId: 's10' }), false);
  assert.equal(sent.length, 1);
});

test('nothing is sent for a session that did not ring, nor to an app that cannot take a notification back', async () => {
  database.pairedPhonesDb.setPush('p1', { endpoint: ENDPOINT, p256dh: 'k', auth: 'a', canDismiss: true });
  assert.equal(await phoneService.dismissPhoneNotifications({ userId, sessionId: 'never-rang' }), false);
  database.pairedPhonesDb.setPush('p1', { endpoint: ENDPOINT, p256dh: 'k', auth: 'a' });
  await notify('s11', { only: 'phone' });
  sent.length = 0;
  assert.equal(await phoneService.dismissPhoneNotifications({ userId, sessionId: 's11' }), false);
  assert.deepEqual(sent, []);
});
