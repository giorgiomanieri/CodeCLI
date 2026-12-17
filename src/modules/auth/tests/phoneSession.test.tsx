import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { AuthProvider, useAuth } from '@/modules/auth/context/AuthContext';
import { expireAuthSession } from '@/shared/authToken';

const makeToken = (name: string, issuedAt = Math.floor(Date.now() / 1000)) => {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256' })}.${encode({ userId: 1, iat: issuedAt, exp: issuedAt + 7 * 86400 })}.${name}`;
};

const server = { phone: 'ok' as 'ok' | 'refused' | 'unreachable', phoneCalls: 0 };
const APP = 'Mozilla/5.0 (Linux; Android 16; wv) CodeCLI-Android/1';

function Gate() {
  const { isLoading, user } = useAuth();
  return <div>{isLoading ? 'loading' : user ? 'workspace' : 'login'}</div>;
}
const open = (userAgent: string) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  render(<AuthProvider><Gate /></AuthProvider>);
};
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  server.phone = 'ok';
  server.phoneCalls = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    const answer = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
    const user = { id: 1, username: 'owner' };
    if (url === '/api/phones/session') {
      server.phoneCalls += 1;
      if (server.phone === 'unreachable') throw new TypeError('Failed to fetch');
      return server.phone === 'ok' ? answer({ success: true, data: { token: makeToken(`phone${server.phoneCalls}`), user } }) : answer({}, 404);
    }
    if (url === '/api/auth/status') return answer({ needsSetup: false });
    if (url === '/api/auth/user') {
      const isSignedIn = Boolean((options?.headers as Record<string, string>)?.Authorization);
      return isSignedIn ? answer({ user }) : answer({}, 401, { 'X-Auth-Error': 'invalid-token' });
    }
    return answer({ hasCompletedOnboarding: true });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('the app signs in by itself when there is no session', async () => {
  open(APP);
  await settle();
  expect(screen.getByText('workspace')).toBeTruthy();
  expect(localStorage.getItem('auth-token')).toContain('.phone1');
});

test('a session that ended while the phone was off is replaced at the start', async () => {
  localStorage.setItem('auth-token', makeToken('old', Math.floor(Date.now() / 1000) - 90 * 86400));
  open(APP);
  await settle();
  expect(screen.getByText('workspace')).toBeTruthy();
  expect(server.phoneCalls).toBe(1);
});

test('a session that ends while the app is open is replaced without showing the login', async () => {
  open(APP);
  await settle();
  act(() => { expireAuthSession(); expireAuthSession(); });
  expect(screen.getByText('workspace')).toBeTruthy();
  await settle();
  expect(screen.getByText('workspace')).toBeTruthy();
  expect(localStorage.getItem('auth-token')).toContain('.phone2');
});

test('a network failure keeps the session and tries again', async () => {
  open(APP);
  await settle();
  server.phone = 'unreachable';
  act(() => { expireAuthSession(); });
  await settle();
  expect(screen.getByText('workspace')).toBeTruthy();
  server.phone = 'ok';
  await settle(5000);
  expect(localStorage.getItem('auth-token')).toContain('.phone3');
});

test('an app opened while the computer is unreachable waits and never shows the login', async () => {
  for (const stored of [null, makeToken('old')]) {
    localStorage.clear();
    if (stored) localStorage.setItem('auth-token', stored);
    server.phone = 'unreachable';
    open(APP);
    await settle();
    expect(screen.getByText('loading')).toBeTruthy();
    server.phone = 'ok';
    await settle(5000);
    expect(screen.getByText('workspace')).toBeTruthy();
    cleanup();
  }
});

test('a disconnected phone ends at the login', async () => {
  open(APP);
  await settle();
  server.phone = 'refused';
  act(() => { expireAuthSession(); });
  await settle();
  expect(screen.getByText('login')).toBeTruthy();
});

test('a browser never asks for a phone session', async () => {
  open('Mozilla/5.0 Chrome/140');
  await settle();
  expect(screen.getByText('login')).toBeTruthy();
  expect(server.phoneCalls).toBe(0);
});
