import type { createPhonesService } from '../phones.service.js';

type Store = Parameters<typeof createPhonesService>[0]['store'];
type Row = NonNullable<ReturnType<Store['getById']>>;

/** The phones' table in memory, for the tests of this module. */
export function createMemoryStore() {
  const rows = new Map<string, Row>();
  const store: Store = {
    create: ({ id, userId, name, keyHash }) => {
      rows.set(id, { id, user_id: userId, name, key_hash: keyHash, created_at: '2026-12-17 10:00:00', last_seen_at: null, push_endpoint: null, push_p256dh: null, push_auth: null, push_dismiss: 0 });
    },
    getById: (id) => rows.get(id),
    findByKeyHash: (hash) => [...rows.values()].find((row) => row.key_hash === hash),
    list: (userId) => [...rows.values()].filter((row) => row.user_id === userId),
    touch: (id, at) => { const row = rows.get(id); if (row) row.last_seen_at = at; },
    setPush: (id, push) => {
      const row = rows.get(id);
      if (row) Object.assign(row, { push_endpoint: push.endpoint, push_p256dh: push.p256dh, push_auth: push.auth, push_dismiss: push.canDismiss ? 1 : 0 });
    },
    remove: (id) => { rows.delete(id); },
    removeAll: () => { rows.clear(); },
  };
  return { store, rows };
}
