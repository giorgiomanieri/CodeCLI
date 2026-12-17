import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';

import express from 'express';

// jsonwebtoken ships no TypeScript declarations in this project.
const jwt = createRequire(import.meta.url)('jsonwebtoken') as {
  sign(payload: object, secret: string): string;
  decode(token: string): unknown;
};

const SECRET = 'phone-session-test';
const DAY = 86_400;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-session-'));
process.env.DATABASE_PATH = path.join(directory, 'auth.db');
process.env.JWT_SECRET = SECRET;

const paired = new Set(['p1']);
let server: http.Server;
let base = '';
let userId = 0;
let closeDatabase: () => void;
let auth: typeof import('../index.js');

before(async () => {
  const database = await import('@/modules/database/index.js');
  await database.initializeDatabase();
  closeDatabase = database.closeConnection;
  userId = Number(database.userDb.createUser('owner', 'unused').id);
  auth = await import('../index.js');
  auth.setPhoneCheck((phoneId: string) => paired.has(phoneId));
  const app = express();
  app.use('/api/auth', express.json(), auth.authRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  closeDatabase();
  fs.rmSync(directory, { recursive: true, force: true });
});

const call = (route: string, token: string, method = 'GET') => fetch(`${base}${route}`, { method, headers: { authorization: `Bearer ${token}` } });
const phoneOf = (token: string | null) => (jwt.decode(token ?? '') as { phoneId?: string } | null)?.phoneId;
const phoneOfSocket = (token: string) => (auth.authenticateWebSocket(token) as { phoneId?: string } | null)?.phoneId;
/** A session past half of its life, which the server renews by itself. */
const agedToken = (phoneId?: string) => {
  const issuedAt = Math.floor(Date.now() / 1000) - 5 * DAY;
  return jwt.sign({ userId, username: 'owner', ...(phoneId ? { phoneId } : {}), iat: issuedAt, exp: issuedAt + 7 * DAY }, SECRET);
};

test('a renewed session keeps its phone', async () => {
  const renewed = (await call('/api/auth/user', agedToken('p1'))).headers.get('x-refreshed-token');
  assert.equal(phoneOf(renewed), 'p1');
  const { token } = await (await call('/api/auth/refresh', auth.generateToken({ id: userId, username: 'owner', phoneId: 'p1' }), 'POST')).json() as { token: string };
  assert.equal(phoneOf(token), 'p1');
});

test("a disconnected phone's session is refused over HTTP and WebSocket", async () => {
  const token = auth.generateToken({ id: userId, username: 'owner', phoneId: 'p1' });
  assert.equal((await call('/api/auth/user', token)).status, 200);
  assert.equal(phoneOfSocket(token), 'p1');
  paired.delete('p1');
  const answer = await call('/api/auth/user', token);
  assert.deepEqual([answer.status, answer.headers.get('x-auth-error')], [401, 'invalid-token']);
  assert.equal((await call('/api/auth/refresh', token, 'POST')).status, 401);
  assert.equal(auth.authenticateWebSocket(token), null);
});

test('a session without a phone is unaffected', async () => {
  const answer = await call('/api/auth/user', agedToken());
  assert.equal(answer.status, 200);
  assert.equal(phoneOf(answer.headers.get('x-refreshed-token')), undefined);
  assert.notEqual(auth.authenticateWebSocket(agedToken()), null);
  assert.equal(phoneOfSocket(agedToken()), undefined);
});
