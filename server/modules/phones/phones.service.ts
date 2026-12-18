import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type { pairedPhonesDb } from '@/modules/database/index.js';
import { AppError, secretsMatch } from '@/shared/utils.js';

type PhonesDependencies = {
  store: Pick<typeof pairedPhonesDb, 'create' | 'getById' | 'findByKeyHash' | 'list' | 'touch' | 'setPush' | 'remove' | 'removeAll'>;
  now: () => number;
  /** The address the phones reach this computer at, once there is one. */
  getHostname: () => Promise<string | undefined>;
};

/** A phone as the settings page shows it. */
type PhoneSummary = { id: string; name: string; createdAt: string; lastSeenAt: string | null; hasNotifications: boolean };

type PhoneSocket = { terminate: () => void; once: (event: 'close', listener: () => void) => unknown };

const CODE_LIFETIME_MS = 5 * 60_000;
const MAX_WRONG_CODES = 5;
const WRONG_CODES_PAUSE_MS = 60_000;
const MAX_TRACKED_ADDRESSES = 1_000;
const SEEN_INTERVAL_MS = 60_000;
const MAX_NAME_LENGTH = 60;
const PUSH_HOST = 'fcm.googleapis.com';

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

/**
 * The phones allowed through the Cloudflare tunnel. A code shown on the
 * computer gives a phone its own key, which lasts until it is disconnected.
 */
export function createPhonesService({ store, now, getHostname }: PhonesDependencies) {
  let pairing: { code: string; userId: number; expiresAt: number } | null = null;
  const wrongCodes = new Map<string, { count: number; firstAt: number }>();
  const sockets = new Map<string, Set<PhoneSocket>>();

  return {
    /** Makes the link for the QR code; the one before it stops working. */
    async createPairing(userId: number): Promise<{ uri: string; expiresAt: number }> {
      const hostname = await getHostname();
      if (!hostname) throw new AppError('Create an address first.', { code: 'PHONE_NO_ADDRESS', statusCode: 409 });
      const code = randomBytes(16).toString('base64url');
      pairing = { code, userId, expiresAt: now() + CODE_LIFETIME_MS };
      return { uri: `codecli://pair?host=${hostname}&code=${code}`, expiresAt: pairing.expiresAt };
    },

    /** Exchanges the code for the key, which is never shown again. */
    claim(code: unknown, name: unknown, address: string): { key: string; phoneId: string } {
      if (!pairing || now() >= pairing.expiresAt || !secretsMatch(code, pairing.code)) {
        // The right code always works: others can share the owner's address, and a code cannot be guessed.
        const wrong = wrongCodes.get(address);
        const isRecent = wrong !== undefined && now() - wrong.firstAt < WRONG_CODES_PAUSE_MS;
        if (isRecent && wrong.count >= MAX_WRONG_CODES) {
          throw new AppError('Too many attempts. Wait a minute and try again.', { code: 'PHONE_TOO_MANY_ATTEMPTS', statusCode: 429 });
        }
        if (wrongCodes.size >= MAX_TRACKED_ADDRESSES) wrongCodes.delete(wrongCodes.keys().next().value as string);
        wrongCodes.set(address, isRecent ? { ...wrong, count: wrong.count + 1 } : { count: 1, firstAt: now() });
        throw new AppError('This code is no longer valid. Show a new one on the computer.', { code: 'PHONE_CODE_INVALID', statusCode: 403 });
      }
      const { userId } = pairing;
      pairing = null;
      wrongCodes.delete(address);
      const key = randomBytes(32).toString('base64url');
      const phoneId = randomUUID();
      const phoneName = (typeof name === 'string' ? name.trim() : '').slice(0, MAX_NAME_LENGTH) || 'Android';
      store.create({ id: phoneId, userId, name: phoneName, keyHash: hashKey(key) });
      return { key, phoneId };
    },

    /** The phone a key belongs to; also notes that it was seen. */
    findByKey(key: string): { id: string; userId: number } | null {
      const phone = key ? store.findByKeyHash(hashKey(key)) : undefined;
      if (!phone) return null;
      if (!phone.last_seen_at || now() - Date.parse(phone.last_seen_at) >= SEEN_INTERVAL_MS) {
        store.touch(phone.id, new Date(now()).toISOString());
      }
      return { id: phone.id, userId: phone.user_id };
    },

    exists: (phoneId: string): boolean => store.getById(phoneId) !== undefined,

    list: (userId: number): PhoneSummary[] => store.list(userId).map((phone) => ({
      id: phone.id,
      name: phone.name,
      // SQLite writes UTC without saying so.
      createdAt: `${phone.created_at.replace(' ', 'T')}Z`,
      lastSeenAt: phone.last_seen_at,
      hasNotifications: phone.push_endpoint !== null,
    })),

    /** Ends a phone's access, also where it is connected right now. */
    disconnect(phoneId: string): void {
      store.remove(phoneId);
      const open = sockets.get(phoneId);
      sockets.delete(phoneId);
      open?.forEach((socket) => socket.terminate());
    },

    /** Ends the access of every phone and the code on the screen. Used when the address is removed. */
    disconnectAll(): void {
      pairing = null;
      store.removeAll();
      const open = [...sockets.values()].flatMap((phoneSockets) => [...phoneSockets]);
      sockets.clear();
      open.forEach((socket) => socket.terminate());
    },

    /** Where Google delivers this phone's notifications. This server calls that address, so no other host is accepted. */
    savePush(phoneId: string, subscription: unknown): void {
      const { endpoint, keys, canDismiss } = (subscription ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; canDismiss?: unknown };
      const url = typeof endpoint === 'string' && URL.canParse(endpoint) ? new URL(endpoint) : null;
      if (url?.protocol !== 'https:' || url.host !== PUSH_HOST || typeof keys?.p256dh !== 'string' || typeof keys.auth !== 'string') {
        throw new AppError('This is not a valid notification address.', { code: 'PHONE_PUSH_INVALID', statusCode: 400 });
      }
      // Only an app that says so removes a notification on a "dismiss" message: an older one would show it empty.
      store.setPush(phoneId, { endpoint: url.href, p256dh: keys.p256dh, auth: keys.auth, canDismiss: canDismiss === true });
    },

    /** Remembers an open connection of a phone, to close it when the phone is disconnected. */
    trackSocket(phoneId: string, socket: PhoneSocket): void {
      const open = sockets.get(phoneId) ?? new Set();
      open.add(socket);
      sockets.set(phoneId, open);
      socket.once('close', () => {
        open.delete(socket);
        if (open.size === 0 && sockets.get(phoneId) === open) sockets.delete(phoneId);
      });
    },
  };
}
