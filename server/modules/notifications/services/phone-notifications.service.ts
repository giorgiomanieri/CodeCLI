import { createRequire } from 'node:module';

import { pairedPhonesDb } from '@/modules/database/index.js';

type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

// web-push ships no TypeScript declarations in this project.
const webPush = createRequire(import.meta.url)('web-push') as {
  sendNotification(subscription: PushSubscription, payload: string, options: { urgency: string; TTL: number }): Promise<unknown>;
};

// A notification an hour late says little about a session.
const LIFETIME_SECONDS = 3600;

/**
 * Sends a notification to the person's paired phones, through Google and
 * encrypted for each phone. Used by the notification orchestrator's `phone` channel.
 */
export async function sendPhoneNotification({ userId, payload }: { userId: number; payload: unknown }): Promise<void> {
  await Promise.all(pairedPhonesDb.listWithPush(userId).map(async (phone) => {
    const endpoint = String(phone.push_endpoint);
    try {
      await webPush.sendNotification(
        { endpoint, keys: { p256dh: String(phone.push_p256dh), auth: String(phone.push_auth) } },
        JSON.stringify(payload),
        // Anything less waits until the phone wakes by itself.
        { urgency: 'high', TTL: LIFETIME_SECONDS },
      );
      // Tells a notification Google took from one the phone did not show.
      console.log('[phones] notification handed to Google', new Date().toISOString());
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        // The app registers again at its next start; the phone stays paired.
        pairedPhonesDb.clearPush(phone.id, endpoint);
      } else {
        console.error('[phones] notification failed:', statusCode ?? (error instanceof Error ? error.message : error));
      }
    }
  }));
}
