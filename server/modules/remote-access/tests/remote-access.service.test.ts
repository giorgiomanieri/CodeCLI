import assert from 'node:assert/strict';
import test from 'node:test';

import { createRemoteAccessService, runCommand } from '../remote-access.service.js';

type Run = Parameters<typeof createRemoteAccessService>[0]['run'];

const HOST = 'pc.tail1234.ts.net';
const PAGE = 'https://login.tailscale.com/f/serve?node=abc';

/** A Tailscale that answers as the real command does, with its own memory of what is shared. */
function fakeTailscale(initial: { state?: string; web?: Record<string, string>; needsConsent?: boolean; isInstalled?: boolean } = {}) {
  const tailscale = { state: 'Running', web: {} as Record<string, string>, needsConsent: false, isInstalled: true, calls: [] as string[], ...initial };
  const run: Run = async (command, args) => {
    const call = args.join(' ');
    tailscale.calls.push(`${command} ${call}`);
    const ok = (output = '') => ({ exitCode: 0, output });
    if (command === 'winget') {
      tailscale.isInstalled = true;
      return ok();
    }
    if (args[0] === 'status') return ok(JSON.stringify({ BackendState: tailscale.state, AuthURL: '', Self: { DNSName: `${HOST}.` } }));
    if (call === 'serve status --json') {
      const Web = Object.fromEntries(Object.entries(tailscale.web).map(([port, Proxy]) => [`${HOST}:${port}`, { Handlers: { '/': { Proxy } } }]));
      return ok(JSON.stringify({ Web }));
    }
    if (args[0] === 'login') return { exitCode: null, output: '', url: 'https://login.tailscale.com/a/1' };
    const port = /--https=(\d+)/.exec(call)?.[1] ?? '';
    if (call.endsWith(' off')) delete tailscale.web[port];
    else if (tailscale.needsConsent) return { exitCode: null, output: PAGE, url: PAGE };
    else tailscale.web[port] = args.at(-1) ?? '';
    return ok();
  };
  const create = (platform: NodeJS.Platform = 'win32') =>
    createRemoteAccessService({ port: 3011, platform, run, findTailscale: () => (tailscale.isInstalled ? 'tailscale' : null) });
  return { tailscale, create };
}

test('the address is shared, named, and withdrawn', async () => {
  const { tailscale, create } = fakeTailscale();
  const service = create();
  assert.equal((await service.getStatus()).state, 'off');
  const on = await service.enable();
  assert.deepEqual([on.state, on.url], ['on', `https://${HOST}`]);
  assert.deepEqual(tailscale.web, { 443: 'http://127.0.0.1:3011' });
  assert.equal((await service.disable()).state, 'off');
  assert.deepEqual(tailscale.web, {});
});

test('what the person already shares is neither replaced nor withdrawn', async () => {
  const { tailscale, create } = fakeTailscale({ web: { 443: 'http://127.0.0.1:8080' } });
  const service = create();
  assert.equal((await service.enable()).url, `https://${HOST}:8443`);
  await service.disable();
  assert.deepEqual(tailscale.web, { 443: 'http://127.0.0.1:8080' });
});

test('the consent page stays at hand until the address is shared', async () => {
  const { tailscale, create } = fakeTailscale({ needsConsent: true });
  const service = create();
  assert.deepEqual(await service.enable().then(({ state, actionUrl }) => [state, actionUrl]), ['off', PAGE]);
  assert.equal((await service.getStatus()).actionUrl, PAGE);
  tailscale.web[443] = 'http://127.0.0.1:3011';
  assert.deepEqual(await service.getStatus().then(({ state, actionUrl }) => [state, actionUrl]), ['on', undefined]);
});

test('a computer that is signed out gets the sign-in page', async () => {
  const { create } = fakeTailscale({ state: 'NeedsLogin' });
  const status = await create().connect();
  assert.deepEqual([status.state, status.actionUrl], ['signed-out', 'https://login.tailscale.com/a/1']);
});

test('installing is offered on Windows only, and ends with Tailscale there', async () => {
  const windows = fakeTailscale({ isInstalled: false, state: 'NeedsLogin' });
  const service = windows.create();
  assert.deepEqual(await service.getStatus().then(({ state, canInstall }) => [state, canInstall]), ['not-installed', true]);
  await service.install();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(await service.getStatus().then(({ state, isInstalling }) => [state, isInstalling]), ['signed-out', false]);

  const linux = fakeTailscale({ isInstalled: false }).create('linux');
  assert.equal((await linux.getStatus()).canInstall, false);
  await assert.rejects(linux.install(), { code: 'TAILSCALE_INSTALL_UNSUPPORTED' });
  await assert.rejects(linux.enable(), { code: 'TAILSCALE_NOT_INSTALLED' });
});

test('a command that waits for the person answers with its page at once', async () => {
  const script = `console.error('To enable, visit:\\n\\n   ${PAGE}\\n'); setTimeout(() => {}, 3000)`;
  const startedAt = Date.now();
  const result = await runCommand(process.execPath, ['-e', script], { timeoutMs: 1500, until: /https:\S+/ });
  assert.deepEqual([result.exitCode, result.url], [null, PAGE]);
  assert.ok(Date.now() - startedAt < 1500);
  assert.equal((await runCommand(process.execPath, ['-e', 'process.exit(3)'], { timeoutMs: 5000 })).exitCode, 3);
});
