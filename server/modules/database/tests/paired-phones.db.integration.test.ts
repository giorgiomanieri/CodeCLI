import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { closeConnection, getConnection } from '@/modules/database/connection.js';
import { initializeDatabase } from '@/modules/database/init-db.js';
import { runMigrations } from '@/modules/database/migrations.js';
import { pairedPhonesDb } from '@/modules/database/repositories/paired-phones.db.js';
import { userDb } from '@/modules/database/repositories/users.js';

test('a phone is kept across migrations, found by its key, and loses only its push address', async () => {
  const previous = process.env.DATABASE_PATH;
  const directory = await mkdtemp(path.join(tmpdir(), 'paired-phones-'));
  closeConnection();
  process.env.DATABASE_PATH = path.join(directory, 'auth.db');
  try {
    await initializeDatabase();
    const userId = Number(userDb.createUser('owner', 'unused').id);
    pairedPhonesDb.create({ id: 'p1', userId, name: 'Pixel', keyHash: 'h1' });
    pairedPhonesDb.create({ id: 'p2', userId, name: 'Galaxy', keyHash: 'h2' });
    pairedPhonesDb.setPush('p1', { endpoint: 'https://fcm.googleapis.com/a', p256dh: 'k', auth: 'a' });
    pairedPhonesDb.touch('p1', '2026-12-17T10:00:00.000Z');
    runMigrations(getConnection());

    const phone = pairedPhonesDb.findByKeyHash('h1');
    assert.deepEqual([phone?.id, phone?.user_id, phone?.name, phone?.last_seen_at], ['p1', userId, 'Pixel', '2026-12-17T10:00:00.000Z']);
    assert.deepEqual(pairedPhonesDb.listWithPush(userId).map(({ id }) => id), ['p1']);
    // The same phone, paired again: only its new pairing is notified.
    pairedPhonesDb.setPush('p2', { endpoint: 'https://fcm.googleapis.com/a', p256dh: 'k', auth: 'a' });
    assert.deepEqual(pairedPhonesDb.listWithPush(userId).map(({ id }) => id), ['p2']);
    pairedPhonesDb.setPush('p1', { endpoint: 'https://fcm.googleapis.com/a', p256dh: 'k', auth: 'a' });
    pairedPhonesDb.clearPush('p1', 'https://fcm.googleapis.com/older');
    assert.equal(pairedPhonesDb.listWithPush(userId).length, 1);
    pairedPhonesDb.clearPush('p1', 'https://fcm.googleapis.com/a');
    assert.equal(pairedPhonesDb.listWithPush(userId).length, 0);
    assert.equal(pairedPhonesDb.list(userId).length, 2);
    pairedPhonesDb.remove('p1');
    assert.equal(pairedPhonesDb.getById('p1'), undefined);
    assert.equal(pairedPhonesDb.findByKeyHash('h1'), undefined);
    pairedPhonesDb.removeAll();
    assert.equal(pairedPhonesDb.list(userId).length, 0);
  } finally {
    closeConnection();
    if (previous === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
