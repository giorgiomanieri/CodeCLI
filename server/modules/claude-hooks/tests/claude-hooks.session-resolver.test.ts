import assert from 'node:assert/strict';
import test from 'node:test';

import { createAppSessionResolver } from '../claude-hooks.session-resolver.js';

type Row = { session_id: string; provider: string; provider_session_id: string | null };

function fakeDb(rows: Row[]) {
  const replaced: Array<[string, string]> = [];
  return {
    replaced,
    getSessionByProviderSessionId: (id: string) => rows.find((row) => row.provider_session_id === id) ?? null,
    getSessionById: (id: string) => rows.find((row) => row.session_id === id) ?? null,
    replaceProviderSession: (sessionId: string, providerSessionId: string) => {
      replaced.push([sessionId, providerSessionId]);
      const row = rows.find((r) => r.session_id === sessionId);
      if (row) row.provider_session_id = providerSessionId;
    },
  };
}

const OLD = '11111111-1111-4111-8111-111111111111';
const NEW = '22222222-2222-4222-8222-222222222222';

test('a known Claude session id maps to its app session, whatever the hint says', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve(OLD), 'app-1');
  assert.equal(resolve(OLD, 'app-2'), 'app-1');
  assert.deepEqual(db.replaced, []);
});

test('an unknown Claude id is mapped by the app session id of the terminal, and recorded', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve(NEW, 'app-1'), 'app-1');
  assert.deepEqual(db.replaced, [['app-1', NEW]]);
  // From now on the new id is known by itself.
  assert.equal(resolve(NEW), 'app-1');
});

test('without a hint, or with a hint the app does not know, an unknown id stays unknown', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve(NEW), null);
  assert.equal(resolve(NEW, 'missing'), null);
  assert.deepEqual(db.replaced, []);
});

test('a hint naming a session of another provider is ignored', () => {
  const db = fakeDb([{ session_id: 'app-c', provider: 'codex', provider_session_id: null }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve(NEW, 'app-c'), null);
  assert.deepEqual(db.replaced, []);
});

test('an id that is not a uuid is never recorded as the provider session', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve('not-a-uuid', 'app-1'), 'app-1');
  assert.deepEqual(db.replaced, []);
});
