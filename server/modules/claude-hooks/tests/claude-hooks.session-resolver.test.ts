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
const NESTED = '44444444-4444-4444-8444-444444444444';

test('only a /clear keeps the old conversation as the earlier part, and tells the open chats', () => {
  const rows = [{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }];
  const reasons: Array<string | undefined> = [];
  const cleared: string[] = [];
  const db = fakeDb(rows);
  const resolve = createAppSessionResolver({
    ...db,
    replaceProviderSession: (sessionId, id, reason) => { reasons.push(reason); db.replaceProviderSession(sessionId, id); },
  }, { onCleared: (id) => cleared.push(id) });
  resolve.noteSessionEnd(OLD, 'clear');
  resolve.noteSessionStart(NEW, 'clear', 'app-1');
  assert.deepEqual([reasons, cleared], [['context_cleared'], ['app-1']]);
  resolve.expectFallback('app-1', NESTED);
  resolve(NESTED, 'app-1');
  assert.deepEqual([reasons, cleared], [['context_cleared', 'edit'], ['app-1']]);
});

test('a known Claude session id maps to its app session, whatever the hint says', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve(OLD), 'app-1');
  assert.equal(resolve(OLD, 'app-2'), 'app-1');
  assert.deepEqual(db.replaced, []);
});

test('a nested claude (from the session\'s Bash tool) inherits the app id but is never mapped to the session', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve(NEW, 'app-1'), null);
  assert.deepEqual(db.replaced, []);
  assert.equal(resolve(OLD, 'app-1'), 'app-1', 'the session itself still resolves');
});

test('after a resume fell back, the fallback\'s own id is mapped and recorded', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  resolve.expectFallback('app-1', NEW);

  assert.equal(resolve(NESTED, 'app-1'), null, 'another unknown id is still a nested claude');
  assert.equal(resolve(NEW, 'app-1'), 'app-1');
  assert.deepEqual(db.replaced, [['app-1', NEW]]);
  // From now on the new id is known by itself.
  assert.equal(resolve(NEW), 'app-1');
});

test('a hook from the known id means the resume worked: the fallback is no longer expected', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  resolve.expectFallback('app-1', NEW);

  assert.equal(resolve(OLD, 'app-1'), 'app-1');
  assert.equal(resolve(NEW, 'app-1'), null);
  assert.deepEqual(db.replaced, []);
});

test('after /clear, the SessionStart(clear) of the session\'s terminal maps the new id, however late the next message', () => {
  let now = 1_000;
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db, { now: () => now });
  resolve.noteSessionEnd(OLD, 'clear');
  assert.equal(resolve.noteSessionStart(NEW, 'clear', 'app-1'), 'app-1');
  assert.deepEqual(db.replaced, [['app-1', NEW]]);

  // The next message comes ten minutes later: the new id is known by itself.
  now += 10 * 60 * 1000;
  assert.equal(resolve(NEW), 'app-1');
  assert.equal(resolve(NESTED, 'app-1'), null, 'a nested claude is still not the session');
});

test('after /clear, an unknown id with no SessionStart(clear) is not taken for the session', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  resolve.noteSessionEnd(OLD, 'clear');
  // A nested claude started meanwhile: SessionStart with source startup, then its own hooks.
  assert.equal(resolve.noteSessionStart(NESTED, 'startup', 'app-1'), null);
  assert.equal(resolve(NESTED, 'app-1'), null);
  assert.deepEqual(db.replaced, []);
  // The real SessionStart(clear) still maps afterwards.
  assert.equal(resolve.noteSessionStart(NEW, 'clear', 'app-1'), 'app-1');
});

test('a SessionStart(clear) that reaches the server just before its SessionEnd(clear) still maps', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve.noteSessionStart(NEW, 'clear', 'app-1'), null, 'no clear of the known id yet');
  resolve.noteSessionEnd(OLD, 'clear');
  assert.deepEqual(db.replaced, [['app-1', NEW]]);
  assert.equal(resolve(NEW), 'app-1');
});

test('a SessionStart(clear) with no clear of the known id, other end reasons or unknown ids map nothing', () => {
  let now = 1_000;
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db, { now: () => now });
  // A nested claude that ran /clear itself: its SessionEnd comes from an id the app does not know.
  resolve.noteSessionEnd(NESTED, 'clear');
  assert.equal(resolve.noteSessionStart(NEW, 'clear', 'app-1'), null);
  resolve.noteSessionEnd(OLD, 'logout');
  assert.equal(resolve.noteSessionStart(NEW, 'clear', 'app-1'), null);
  // An old unmatched SessionStart(clear) is not picked up by a much later /clear.
  now += 60_000;
  resolve.noteSessionEnd(OLD, 'clear');
  assert.deepEqual(db.replaced, []);
  assert.equal(resolve(NEW, 'app-1'), null);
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

test('an id that is not a uuid is never mapped or recorded', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: OLD }]);
  const resolve = createAppSessionResolver(db);
  resolve.expectFallback('app-1', 'not-a-uuid');
  resolve.noteSessionEnd(OLD, 'clear');
  assert.equal(resolve.noteSessionStart('not-a-uuid', 'clear', 'app-1'), null);
  assert.equal(resolve('not-a-uuid', 'app-1'), null);
  assert.deepEqual(db.replaced, []);
});
test('a session with no Claude id yet takes the first one its terminal reports', () => {
  const db = fakeDb([{ session_id: 'app-1', provider: 'claude', provider_session_id: null }]);
  const resolve = createAppSessionResolver(db);
  assert.equal(resolve(NEW, 'app-1'), 'app-1');
  assert.deepEqual(db.replaced, [['app-1', NEW]]);
  assert.equal(resolve(NESTED, 'app-1'), null, 'from then on it has a known id to keep');
});
