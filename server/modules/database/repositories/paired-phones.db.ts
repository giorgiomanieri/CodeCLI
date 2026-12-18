import { getConnection } from '@/modules/database/connection.js';

type PairedPhoneRow = {
  id: string;
  user_id: number;
  name: string;
  key_hash: string;
  created_at: string;
  last_seen_at: string | null;
  push_endpoint: string | null;
  push_p256dh: string | null;
  push_auth: string | null;
  /** 1 when the phone's app removes a notification on a "dismiss" message (see sendPhoneDismissal). */
  push_dismiss: number;
};

/** Phones uses this repository for the paired phones, Notifications for where to reach them. */
export const pairedPhonesDb = {
  create({ id, userId, name, keyHash }: { id: string; userId: number; name: string; keyHash: string }): void {
    getConnection().prepare('INSERT INTO paired_phones (id, user_id, name, key_hash) VALUES (?, ?, ?, ?)').run(id, userId, name, keyHash);
  },

  getById(id: string): PairedPhoneRow | undefined {
    return getConnection().prepare('SELECT * FROM paired_phones WHERE id = ?').get(id) as PairedPhoneRow | undefined;
  },

  findByKeyHash(keyHash: string): PairedPhoneRow | undefined {
    return getConnection().prepare('SELECT * FROM paired_phones WHERE key_hash = ?').get(keyHash) as PairedPhoneRow | undefined;
  },

  list(userId: number): PairedPhoneRow[] {
    return getConnection().prepare('SELECT * FROM paired_phones WHERE user_id = ? ORDER BY rowid').all(userId) as PairedPhoneRow[];
  },

  listWithPush(userId: number): PairedPhoneRow[] {
    return getConnection().prepare('SELECT * FROM paired_phones WHERE user_id = ? AND push_endpoint IS NOT NULL').all(userId) as PairedPhoneRow[];
  },

  touch(id: string, seenAt: string): void {
    getConnection().prepare('UPDATE paired_phones SET last_seen_at = ? WHERE id = ?').run(seenAt, id);
  },

  /**
   * An address belongs to one phone: an earlier pairing of the same phone loses it, or each notification would arrive twice.
   * `canDismiss` is what the app said when it registered: whether it understands a "dismiss" message.
   */
  setPush(id: string, { endpoint, p256dh, auth, canDismiss = false }: { endpoint: string; p256dh: string; auth: string; canDismiss?: boolean }): void {
    const db = getConnection();
    db.transaction(() => {
      db.prepare('UPDATE paired_phones SET push_endpoint = NULL, push_p256dh = NULL, push_auth = NULL, push_dismiss = 0 WHERE push_endpoint = ? AND id <> ?').run(endpoint, id);
      db.prepare('UPDATE paired_phones SET push_endpoint = ?, push_p256dh = ?, push_auth = ?, push_dismiss = ? WHERE id = ?').run(endpoint, p256dh, auth, canDismiss ? 1 : 0, id);
    })();
  },

  /** Forgets an address that no longer works, unless the phone registered another one meanwhile. */
  clearPush(id: string, endpoint: string): void {
    getConnection().prepare('UPDATE paired_phones SET push_endpoint = NULL, push_p256dh = NULL, push_auth = NULL WHERE id = ? AND push_endpoint = ?').run(id, endpoint);
  },

  remove(id: string): void {
    getConnection().prepare('DELETE FROM paired_phones WHERE id = ?').run(id);
  },

  removeAll(): void {
    getConnection().prepare('DELETE FROM paired_phones').run();
  },
};
