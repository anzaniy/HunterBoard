import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, verifySessionToken, safeEqual } from '../lib/auth.mjs';

const secret = 'test-secret-0123456789';

test('token round-trips and expires', async () => {
  const now = 1_700_000_000_000;
  const token = await createSessionToken('admin', secret, now);
  assert.equal(await verifySessionToken(token, secret, now + 1000), 'admin');
  assert.equal(await verifySessionToken(token, secret, now + 8 * 3600 * 1000 + 1), null);
});

test('wrong secret, tampering and garbage are rejected', async () => {
  const token = await createSessionToken('admin', secret, Date.now());
  assert.equal(await verifySessionToken(token, 'other-secret'), null);
  assert.equal(await verifySessionToken(`${token.slice(0, -1)}x`, secret), null);
  assert.equal(await verifySessionToken('not-a-token', secret), null);
  assert.equal(await verifySessionToken('', secret), null);
});

test('safeEqual compares without early exit', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});