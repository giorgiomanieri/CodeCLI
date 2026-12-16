import assert from 'node:assert/strict';
import test from 'node:test';

import { getClientAddress, isLocalRequest } from '@/shared/utils.js';

const request = (remoteAddress: string, forwarded?: string) =>
  ({ socket: { remoteAddress }, headers: forwarded ? { 'x-forwarded-for': forwarded } : {} }) as Parameters<typeof isLocalRequest>[0];

test('a device that comes through a proxy on this computer is not this computer', () => {
  assert.equal(isLocalRequest(request('127.0.0.1')), true);
  assert.equal(isLocalRequest(request('127.0.0.1', '100.64.0.9')), false);
  assert.equal(isLocalRequest(request('192.168.1.5')), false);
  assert.equal(getClientAddress(request('::1', '100.64.0.9')), '100.64.0.9');
});

test('the forwarded header is not believed from anywhere else', () => {
  assert.equal(getClientAddress(request('192.168.1.5', '10.0.0.1')), '192.168.1.5');
});
