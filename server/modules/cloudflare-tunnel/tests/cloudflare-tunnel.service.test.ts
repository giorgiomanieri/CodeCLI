import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createCloudflareTunnelService } from '../cloudflare-tunnel.service.js';

type Dependencies = Parameters<typeof createCloudflareTunnelService>[0];
type Run = Dependencies['run'];

const TUNNEL_ID = '11111111-2222-3333-4444-555555555555';

/** A cloudflared that answers as the real command does, in a data folder and a home of its own. */
function setup({ routeOutput, hasUserSignIn = true }: { routeOutput?: string; hasUserSignIn?: boolean } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codecli-cloudflare-'));
  const homeDir = path.join(root, 'home');
  const dataDir = path.join(root, 'data');
  const userCert = path.join(homeDir, '.cloudflared', 'cert.pem');
  fs.mkdirSync(path.dirname(userCert), { recursive: true });
  fs.writeFileSync(path.join(homeDir, '.cloudflared', 'config.yml'), 'tunnel: mine');
  if (hasUserSignIn) fs.writeFileSync(userCert, 'user');
  const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = [];
  const run: Run = async (_command, args, options) => {
    calls.push({ args, env: options.env ?? {} });
    const call = args.join(' ');
    if (call === 'tunnel login') return { exitCode: null, output: '', url: 'https://dash.cloudflare.com/argotunnel?x=1' };
    if (args.includes('create')) return { exitCode: 0, output: JSON.stringify({ id: TUNNEL_ID, name: args.at(-1) }) };
    if (call.includes('route dns')) {
      const output = routeOutput ?? `INF Added CNAME ${args.at(-1)} which will route to this tunnel tunnelID=${TUNNEL_ID}`;
      return { exitCode: output.includes('already exists') ? 1 : 0, output };
    }
    return { exitCode: 0, output: '' };
  };
  const tunnel = { starts: [] as string[][], isRunning: false };
  const create = () => createCloudflareTunnelService({
    dataDir, homeDir, platform: 'win32', run,
    environment: { PATH: 'x', TUNNEL_FORCE_PROVISIONING_DNS: 'true' },
    findCloudflared: () => 'cloudflared',
    tunnel: {
      start: async (_command, args) => { tunnel.starts.push(args); tunnel.isRunning = true; },
      stop: async () => { tunnel.isRunning = false; },
      getState: () => (tunnel.isRunning ? 'connected' : 'stopped'),
      getLastError: () => undefined,
    },
  });
  const commands = () => calls.map(({ args }) => args.join(' '));
  return { create, calls, commands, tunnel, dataDir, homeDir, userCert };
}

const codeOf = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

test('a new address creates its own tunnel and never overwrites DNS', async () => {
  const { create, calls, commands, tunnel, dataDir } = setup();
  const service = create();
  await service.startIfEnabled(4000);
  assert.equal((await service.getStatus()).state, 'no-address');
  const status = await service.createAddress(' CodeCLI.Example.it ');
  assert.deepEqual([status.state, status.hostname], ['on', 'codecli.example.it']);
  assert.ok(commands().some((call) => call.endsWith(`route dns ${TUNNEL_ID} codecli.example.it`)));
  for (const { args, env } of calls) {
    assert.ok(!args.includes('--overwrite-dns'));
    if (args.includes('route')) assert.ok(!args.includes('-f'));
    assert.equal(env.TUNNEL_FORCE_PROVISIONING_DNS, undefined);
    assert.ok(args[args.indexOf('--config') + 1].startsWith(dataDir));
    assert.ok(args.includes('--origincert'));
  }
  const config = fs.readFileSync(path.join(dataDir, 'config.yml'), 'utf8');
  assert.match(config, /hostname: "codecli\.example\.it"\s+service: "http:\/\/127\.0\.0\.1:4000"/);
  assert.match(config, /service: "http_status:404"/);
  assert.equal(tunnel.starts.length, 1);
});

test('a name already taken leaves nothing behind', async () => {
  const { create, commands, tunnel } = setup({ routeOutput: 'Failed to add route: code: 1003, reason: An A, AAAA, or CNAME record with that host already exists.' });
  const service = create();
  await assert.rejects(service.createAddress('codecli.example.it'), codeOf('CLOUDFLARE_NAME_TAKEN'));
  assert.ok(commands().some((call) => call.includes('delete') && call.endsWith(TUNNEL_ID)));
  assert.equal((await service.getStatus()).state, 'no-address');
  assert.equal(tunnel.starts.length, 0);
});

test('a name outside the signed-in domain is refused and undone', async () => {
  const { create, commands } = setup({ routeOutput: 'INF Added CNAME codecli.a.it.b.it which will route to this tunnel' });
  const service = create();
  await assert.rejects(service.createAddress('codecli.a.it'), (error: unknown) =>
    codeOf('CLOUDFLARE_WRONG_DOMAIN')(error) && (error as { params: { created: string } }).params.created === 'codecli.a.it.b.it');
  assert.ok(commands().some((call) => call.includes('delete')));
  assert.equal((await service.getStatus()).state, 'no-address');
});

test('an invalid name is refused before any command', async () => {
  const { create, calls } = setup();
  for (const name of ['http://x', 'localhost', 'a b.it', '-x.it', '', 'x.it/a', 'x.it"\n']) {
    await assert.rejects(create().createAddress(name), codeOf('CLOUDFLARE_INVALID_NAME'));
  }
  assert.equal(calls.length, 0);
});

test("the person's own sign-in is reused, and another domain signs in apart", async () => {
  const { create, calls, dataDir, homeDir, userCert } = setup();
  const service = create();
  assert.equal((await service.getStatus()).state, 'no-address');
  const status = await service.signIn({ useOtherDomain: true });
  assert.deepEqual([status.state, status.actionUrl], ['signed-out', 'https://dash.cloudflare.com/argotunnel?x=1']);
  const loginHome = path.join(dataDir, 'login-home');
  assert.deepEqual([calls[0].env.HOME, calls[0].env.USERPROFILE], [loginHome, loginHome]);
  fs.mkdirSync(path.join(loginHome, '.cloudflared'), { recursive: true });
  fs.writeFileSync(path.join(loginHome, '.cloudflared', 'cert.pem'), 'own');
  const after = await service.getStatus();
  assert.deepEqual([after.state, after.actionUrl], ['no-address', undefined]);
  assert.equal(fs.readFileSync(userCert, 'utf8'), 'user');
  assert.equal(fs.readFileSync(path.join(homeDir, '.cloudflared', 'config.yml'), 'utf8'), 'tunnel: mine');
});

test('turning off keeps the address across restarts; removing deletes only our tunnel', async () => {
  const { create, commands, tunnel } = setup();
  const first = create();
  await first.startIfEnabled(4000);
  await first.createAddress('codecli.example.it');
  assert.equal((await first.disable()).state, 'off');

  const second = create();
  await second.startIfEnabled(4001);
  assert.deepEqual([(await second.getStatus()).state, tunnel.starts.length], ['off', 1]);
  assert.equal((await second.enable()).state, 'on');

  const third = create();
  await third.startIfEnabled(4002);
  assert.equal(tunnel.starts.length, 3);
  assert.equal((await third.remove()).state, 'no-address');
  assert.deepEqual(commands().filter((call) => call.includes('delete')).map((call) => call.split(' ').at(-1)), [TUNNEL_ID]);
});
