import http from 'node:http';
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';

import { markTunnelSocket } from '@/shared/utils.js';

import type { createPhonesService } from './phones.service.js';

type TunnelServerDependencies = {
  phones: Pick<ReturnType<typeof createPhonesService>, 'findByKey' | 'trackSocket'>;
  app: RequestListener;
  /** The server of the local network, whose websocket gateway takes the admitted connections. */
  mainServer: Server;
};

const COOKIE_NAME = 'codecli_phone';
const CLAIM_PATH = '/api/phones/claim';
/** For programs on this computer, which some of these routes recognise by their loopback address. */
const INTERNAL_PATHS = ['/api/claude-hooks', '/api/nested-sessions-mcp', '/api/browser-use-mcp', '/api/local', '/api/agent'];
/** Inside an internal path, but read by the interface after its sign-in. */
const INTERFACE_PATHS = ['/api/claude-hooks/activity'];
/** Changed only from the computer or its own network. */
const MANAGED_PATHS = ['/api/cloudflare-tunnel', '/api/remote-access', '/api/phones'];
/** What the app itself changes among those. */
const APP_PATHS = [CLAIM_PATH, '/api/phones/session', '/api/phones/push'];

const admittedPhones = new WeakMap<object, { id: string; userId: number }>();

/** The phone a request of the tunnel was admitted for. Used by the module's routes. */
export function getRequestPhone(request: object): { id: string; userId: number } | null {
  return admittedPhones.get(request) ?? null;
}

const isUnder = (path: string, parents: string[]) => parents.some((parent) => path === parent || path.startsWith(`${parent}/`));

/** The path as the most lenient route would read it; null when it could also be read as another one. */
function readPath(request: IncomingMessage): string | null {
  try {
    const segments = (request.url ?? '').split(/[?#]/)[0].split('/').map((segment) => decodeURIComponent(segment));
    if (segments[0] !== '' || segments.some((segment) => segment === '.' || segment === '..' || segment.includes('\\'))) return null;
    const path = segments.join('/').toLowerCase().replace(/\/{2,}/g, '/');
    return path.length > 1 ? path.replace(/\/$/, '') : path;
  } catch {
    return null;
  }
}

function readKey(request: IncomingMessage): string {
  const cookies = (request.headers.cookie ?? '').split(';').map((cookie) => cookie.trim());
  return cookies.find((cookie) => cookie.startsWith(`${COOKIE_NAME}=`))?.slice(COOKIE_NAME.length + 1) ?? '';
}

/**
 * Keeps an answer out of Cloudflare's cache, which by default takes any path
 * that ends like a file and would then serve it without asking this server.
 * The phone's own cache goes on working.
 */
function keepPrivate(response: ServerResponse): void {
  response.setHeader('CDN-Cache-Control', 'no-store');
  const writeHead = response.writeHead.bind(response) as (...args: unknown[]) => ServerResponse;
  response.writeHead = ((...args: unknown[]) => {
    const cacheControl = String(response.getHeader('Cache-Control') ?? 'private, no-cache');
    response.setHeader('Cache-Control', cacheControl.replace(/\bpublic\b/i, 'private'));
    return writeHead(...args);
  }) as typeof response.writeHead;
}

/**
 * The server only the Cloudflare tunnel reaches. Paired phones go on to the
 * same app as everyone else; to anyone else nothing seems to be here. Used by
 * the server entrypoint, which opens it on a loopback port.
 */
export function createTunnelServer({ phones, app, mainServer }: TunnelServerDependencies): Server {
  /** Whether a request may go on; notes which phone it is from. */
  const admit = (request: IncomingMessage): boolean => {
    markTunnelSocket(request.socket);
    const path = readPath(request);
    if (path === null) return false;
    // The one way in without a key: exactly as the app writes it.
    if (request.method === 'POST' && request.url === CLAIM_PATH) return true;
    const phone = phones.findByKey(readKey(request));
    if (!phone) return false;
    if (isUnder(path, INTERNAL_PATHS) && !isUnder(path, INTERFACE_PATHS)) return false;
    const isChange = request.method !== 'GET' && request.method !== 'HEAD';
    if (isChange && isUnder(path, MANAGED_PATHS) && !APP_PATHS.includes(path)) return false;
    admittedPhones.set(request, phone);
    return true;
  };

  const server = http.createServer((request, response) => {
    if (admit(request)) {
      keepPrivate(response);
      const phone = getRequestPhone(request);
      // A long answer, such as a stream, ends with the phone's access.
      if (phone) phones.trackSocket(phone.id, { terminate: () => response.destroy(), once: (event, listener) => response.once(event, listener) });
      app(request, response);
      return;
    }
    request.resume();
    response.writeHead(404, { 'Content-Length': 0, 'Cache-Control': 'no-store', 'CDN-Cache-Control': 'no-store' });
    response.end();
  });

  server.on('upgrade', (request, socket, head) => {
    const phone = admit(request) ? getRequestPhone(request) : null;
    if (!phone) {
      socket.on('error', () => undefined);
      socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    phones.trackSocket(phone.id, { terminate: () => socket.destroy(), once: (event, listener) => socket.once(event, listener) });
    mainServer.emit('upgrade', request, socket, head);
  });

  return server;
}
