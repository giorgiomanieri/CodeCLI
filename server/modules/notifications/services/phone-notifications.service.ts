import { createRequire } from 'node:module';

import { pairedPhonesDb } from '@/modules/database/index.js';

type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type PairedPhone = ReturnType<typeof pairedPhonesDb.listWithPush>[number];

// web-push ships no TypeScript declarations in this project.
const webPush = createRequire(import.meta.url)('web-push') as {
  sendNotification(subscription: PushSubscription, payload: string, options: { urgency: string; TTL: number }): Promise<unknown>;
};

// A notification an hour late says little about a session.
const LIFETIME_SECONDS = 3600;
// A notification stays on the phone until it is removed: one rung a day ago is still worth taking back.
const RINGING_MEMORY_MS = 24 * 3600 * 1000;

/**
 * The sessions whose notification is on the phones and not yet seen, by user, with when it rang.
 * Only these are worth a "dismiss" message, so looking at a session costs no push otherwise.
 */
const ringingSessions = new Map<number, Map<string, number>>();

function readSessionId(payload: unknown): string | null {
  const sessionId = (payload as { data?: { sessionId?: unknown } } | null)?.data?.sessionId;
  return typeof sessionId === 'string' && sessionId ? sessionId : null;
}

/** Sends one message to one phone; a registration Google no longer knows is dropped (the app registers again at its next start). */
async function pushToPhone(phone: PairedPhone, payload: unknown, urgency: 'high' | 'normal'): Promise<boolean> {
  const endpoint = String(phone.push_endpoint);
  try {
    await webPush.sendNotification(
      { endpoint, keys: { p256dh: String(phone.push_p256dh), auth: String(phone.push_auth) } },
      JSON.stringify(payload),
      { urgency, TTL: LIFETIME_SECONDS },
    );
    return true;
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode === 404 || statusCode === 410) {
      pairedPhonesDb.clearPush(phone.id, endpoint);
    } else {
      console.error('[phones] notification failed:', statusCode ?? (error instanceof Error ? error.message : error));
    }
    return false;
  }
}

/**
 * Sends a notification to the person's paired phones, through Google and
 * encrypted for each phone. Used by the notification orchestrator's `phone` channel.
 */
export async function sendPhoneNotification({ userId, payload }: { userId: number; payload: unknown }): Promise<void> {
  const phones = pairedPhonesDb.listWithPush(userId);
  const sessionId = readSessionId(payload);
  if (sessionId && phones.some((phone) => phone.push_dismiss === 1)) {
    const sessions = ringingSessions.get(userId) ?? new Map<string, number>();
    sessions.set(sessionId, Date.now());
    ringingSessions.set(userId, sessions);
  }
  await Promise.all(phones.map(async (phone) => {
    // Anything less than high waits until the phone wakes by itself.
    if (await pushToPhone(phone, payload, 'high')) {
      // Tells a notification Google took from one the phone did not show.
      console.log('[phones] notification handed to Google', new Date().toISOString());
    }
  }));
}

/**
 * The person has seen the session on the computer: the phones that can take back a notification
 * remove theirs for it. Nothing is sent when no notification of that session is on the phones.
 * The message goes at normal urgency, as Android slows down an app whose urgent messages show
 * nothing: a phone asleep removes the notification when it wakes.
 * Used by this module's routes for the "seen on this computer" call of the interface.
 * @returns whether a message was sent
 */
export async function dismissPhoneNotifications({ userId, sessionId }: { userId: number; sessionId: string }): Promise<boolean> {
  const sessions = ringingSessions.get(userId);
  const rangAt = sessions?.get(sessionId);
  if (!sessions || rangAt === undefined) return false;
  sessions.delete(sessionId);
  for (const [otherId, at] of sessions) {
    if (Date.now() - at > RINGING_MEMORY_MS) sessions.delete(otherId);
  }
  if (sessions.size === 0) ringingSessions.delete(userId);
  if (Date.now() - rangAt > RINGING_MEMORY_MS) return false;

  const phones = pairedPhonesDb.listWithPush(userId).filter((phone) => phone.push_dismiss === 1);
  const results = await Promise.all(phones.map((phone) => pushToPhone(phone, { type: 'dismiss', data: { sessionId } }, 'normal')));
  return results.some(Boolean);
}
