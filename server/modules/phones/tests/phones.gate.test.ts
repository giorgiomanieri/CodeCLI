import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';

import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

import { isLocalRequest } from '@/shared/utils.js';

import { createTunnelServer } from '../phones.gate.js';
import { createPhonesRouter } from '../phones.routes.js';
import { createPhonesService } from '../phones.service.js';

import { createMemoryStore } from './fakes.js';

const service = createPhonesService({ store: createMemoryStore().store, now: Date.now, getHostname: async () => 'codecli.example.it' });
const app = express();
app.use('/api/phones', express.json(), createPhonesRouter({
  service,
  authenticateToken: (req, res, next) => {
    if (req.headers.authorization !== 'Bearer ok') { res.status(401).json({}); return; }
    (req as unknown as { user: unknown }).user = { id: 1 };
    next();
  },
  issueSession: (userId, phoneId) => ({ token: `token-${phoneId}`, user: { id: userId, username: 'owner' } }),
  getVapidPublicKey: () => 'vapid',
}));
app.get('/assets/app.js', (_req, res) => { res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); res.send('x'); });
app.get('/api/assets/photo.png', (_req, res) => { res.send('x'); });
app.get('/stream', (_req, res) => { res.write('first'); });
app.get('/whereami', (req, res) => { res.json({ isLocal: isLocalRequest(req) }); });
app.all('*', (_req, res) => { res.send('CodeCLI'); });

const mainServer = http.createServer(app);
new WebSocketServer({ server: mainServer }).on('connection', (socket) => { socket.send('hello'); });
const tunnelServer = createTunnelServer({ phones: service, app, mainServer });
let main = '';
let tunnel = '';
let cookie = '';

before(async () => {
  for (const server of [mainServer, tunnelServer]) await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  main = `127.0.0.1:${(mainServer.address() as AddressInfo).port}`;
  tunnel = `127.0.0.1:${(tunnelServer.address() as AddressInfo).port}`;
});
after(() => {
  for (const server of [mainServer, tunnelServer]) {
    server.closeAllConnections();
    server.close();
  }
});

const call = (path: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: unknown } = {}, host = tunnel) =>
  fetch(`http://${host}${path}`, {
    method,
    headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

/** What the websocket server says first, or `refused`. */
const greet = (path: string, headers: Record<string, string> = {}) => new Promise<string>((resolve) => {
  const socket = new WebSocket(`ws://${tunnel}${path}`, { headers });
  socket.on('message', (data) => { resolve(String(data)); socket.terminate(); });
  socket.on('error', () => resolve('refused'));
});

async function pairPhone(): Promise<string> {
  const { uri } = await service.createPairing(1);
  const answer = await call('/api/phones/claim', { method: 'POST', body: { code: new URL(uri).searchParams.get('code'), name: 'Pixel' } });
  assert.equal(answer.status, 200);
  const { data } = await answer.json() as { data: { key: string } };
  return `codecli_phone=${data.key}`;
}

test('without a key every path answers an empty 404', async () => {
  const paths = ['/', '/health', '/index.html', '/api/auth/status', '/api/auth/login', '/api/phones', '/api/phones/self', '/sw.js', '/api/phones/claim', '/api/phones/claim/../../../health'];
  for (const path of paths) {
    for (const headers of [{}, { cookie: 'codecli_phone=wrong' }, { authorization: 'Bearer ok' }] as Array<Record<string, string>>) {
      const answer = await call(path, { headers });
      assert.deepEqual([path, answer.status, (await answer.text()).length], [path, 404, 0]);
    }
  }
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { username: 'a', password: 'b' } })).status, 404);
  for (const path of ['/ws', '/shell']) assert.equal(await greet(path, { cookie: 'codecli_phone=wrong' }), 'refused');
});

test('a paired phone reaches the app, its session and the websocket', async () => {
  cookie = await pairPhone();
  assert.equal(await (await call('/', { headers: { cookie: `other=1; ${cookie}` } })).text(), 'CodeCLI');
  const session = await (await call('/api/phones/session', { method: 'POST', headers: { cookie } })).json() as { data: { token: string; user: { username: string } } };
  assert.match(session.data.token, /^token-/);
  assert.equal(session.data.user.username, 'owner');
  const self = await (await call('/api/phones/self', { headers: { cookie } })).json() as { data: unknown };
  assert.deepEqual(self.data, { vapidPublicKey: 'vapid' });
  assert.equal(await greet('/ws', { cookie }), 'hello');
});

test('forged headers never make a tunnel request local', async () => {
  for (const headers of [{ cookie }, { cookie, 'x-forwarded-for': '127.0.0.1' }] as Array<Record<string, string>>) {
    assert.deepEqual(await (await call('/whereami', { headers })).json(), { isLocal: false });
  }
  assert.deepEqual(await (await call('/whereami', {}, main)).json(), { isLocal: true });
});

test('the internal and managing routes are closed even to a paired phone', async () => {
  const closed: Array<[string, string]> = [
    ['POST', '/api/claude-hooks/event'], ['GET', '/API/Claude-Hooks/x'], ['POST', '/api/nested-sessions-mcp/x'], ['POST', '/api/browser-use-mcp/x'],
    ['GET', '/api/local/agents-busy'], ['POST', '/api/agent'], ['POST', '/api/phones/pairing'], ['POST', '/api/phones/Pairing/'], ['DELETE', '/api/phones/p1'],
    ['POST', '/api/cloudflare-tunnel/disable'], ['DELETE', '/api/cloudflare-tunnel'], ['POST', '/api/remote-access/enable'], ['POST', '/%61pi/claude-hooks/event'],
  ];
  for (const [method, path] of closed) {
    const answer = await call(path, { method, headers: { cookie, authorization: 'Bearer ok' } });
    assert.deepEqual([path, answer.status], [path, 404]);
  }
  // The interface itself reads these two, after its sign-in.
  assert.equal((await call('/api/claude-hooks/activity', { headers: { cookie } })).status, 200);
  assert.equal((await call('/api/claude-hooks-settings', { headers: { cookie } })).status, 200);
  assert.equal((await call('/api/agents-busy', { headers: { cookie } })).status, 200);
  assert.equal((await call('/api/cloudflare-tunnel', { headers: { cookie } })).status, 200);
});

test('the main port is unchanged, and serves nothing that is for phones', async () => {
  assert.equal(await (await call('/', {}, main)).text(), 'CodeCLI');
  assert.equal((await call('/api/phones/session', { method: 'POST', headers: { cookie } }, main)).status, 404);
  assert.equal((await call('/api/phones/claim', { method: 'POST', body: { code: 'x' } }, main)).status, 404);
  assert.equal((await call('/api/phones', {}, main)).status, 401);
  const list = await (await call('/api/phones', { headers: { authorization: 'Bearer ok' } }, main)).json() as { data: Array<{ name: string }> };
  assert.deepEqual(list.data.map(({ name }) => name), ['Pixel']);
});

test('nothing that passes is left in a shared cache, where a stranger would get it', async () => {
  const cacheOf = async (path: string, headers: Record<string, string> = { cookie }) => {
    const answer = await call(path, { headers });
    return [answer.headers.get('cdn-cache-control'), answer.headers.get('cache-control')];
  };
  assert.deepEqual(await cacheOf('/assets/app.js'), ['no-store', 'private, max-age=31536000, immutable']);
  assert.deepEqual(await cacheOf('/api/assets/photo.png'), ['no-store', 'private, no-cache']);
  // Or the phone would be told that a file does not exist.
  assert.deepEqual(await cacheOf('/assets/app.js', {}), ['no-store', 'no-store']);
});

test('a disconnected phone loses the open websocket at once', async () => {
  const own = await pairPhone();
  const socket = new WebSocket(`ws://${tunnel}/ws`, { headers: { cookie: own } });
  await new Promise((resolve) => { socket.on('message', resolve); });
  const closed = new Promise((resolve) => { socket.on('close', resolve); });
  const phone = service.findByKey(own.split('=')[1]);
  const answer = await call(`/api/phones/${phone?.id}`, { method: 'DELETE', headers: { authorization: 'Bearer ok' } }, main);
  assert.equal(answer.status, 200);
  await closed;
  assert.equal((await call('/', { headers: { cookie: own } })).status, 404);
});

/** Sends the path as it is written; fetch would tidy it. */
const callRaw = (path: string, method = 'POST', headers: Record<string, string> = {}) => new Promise<{ status?: number; text: string }>((resolve, reject) => {
  const [hostname, port] = tunnel.split(':');
  http.request({ hostname, port, path, method, headers }, (answer) => {
    let text = '';
    answer.on('data', (chunk) => { text += String(chunk); });
    answer.on('end', () => resolve({ status: answer.statusCode, text }));
  }).on('error', reject).end();
});

test('a path that could be read in two ways is refused', async () => {
  for (const path of ['/api/settings/../phones/claim', '/api/settings/%2e%2e/phones/claim', '/API/phones/claim', '//api/phones/claim', '/api/phones/claim/', '/x\\..\\api/phones/claim', 'http://x/api/phones/claim']) {
    assert.deepEqual([path, await callRaw(path)], [path, { status: 404, text: '' }]);
  }
  const key = await pairPhone();
  for (const path of ['/api/claude-hooks/../x', '/api/cloudflare-tunnel/%2E%2e/x', '/api/phones/..']) {
    assert.deepEqual([path, await callRaw(path, 'POST', { cookie: key })], [path, { status: 404, text: '' }]);
  }
});

test('disconnecting also ends an answer still under way', async () => {
  const key = await pairPhone();
  const answer = await call('/stream', { headers: { cookie: key } });
  const ended = answer.text().then(() => 'complete', () => 'cut');
  service.disconnect(service.list(1).at(-1)?.id ?? '');
  assert.equal(await Promise.race([ended, new Promise((resolve) => { setTimeout(() => resolve('still open'), 500); })]), 'cut');
});
