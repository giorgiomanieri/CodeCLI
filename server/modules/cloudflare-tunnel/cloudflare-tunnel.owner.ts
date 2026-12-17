import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/**
 * Lets one server at a time run the tunnel of a data folder: two would send
 * each other's phones to the wrong one. The claim is an open local socket,
 * which the system closes by itself when its server ends in any way. Used by
 * the module's composition.
 */
export function createTunnelOwner(dataDir: string) {
  const address = process.platform === 'win32'
    ? `\\\\.\\pipe\\codecli-cloudflare-${createHash('sha256').update(path.resolve(dataDir).toLowerCase()).digest('hex').slice(0, 16)}`
    : path.join(dataDir, 'owner.sock');
  let held: net.Server | null = null;

  const listen = () => new Promise<net.Server | null>((resolve) => {
    const server = net.createServer((socket) => socket.destroy());
    server.once('error', () => resolve(null));
    server.listen(address, () => {
      server.unref();
      resolve(server);
    });
  });
  const isAnswered = () => new Promise<boolean>((resolve) => {
    const socket = net.connect(address);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });

  return {
    async claim(): Promise<boolean> {
      if (held) return true;
      fs.mkdirSync(dataDir, { recursive: true });
      held = await listen();
      // On macOS and Linux the file of a server that crashed stays behind.
      if (!held && process.platform !== 'win32' && !await isAnswered()) {
        fs.rmSync(address, { force: true });
        held = await listen();
      }
      return held !== null;
    },
    async release(): Promise<void> {
      const server = held;
      held = null;
      if (server) await new Promise<void>((resolve) => { server.close(() => resolve()); });
    },
  };
}
