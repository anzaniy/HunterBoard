import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, verifySessionToken, safeEqual, hashPassword, verifyPassword } from '../lib/auth.mjs';

const secret = 'test-secret-0123456789';

test('token round-trips with an account version and expires', async () => {
  const now = 1_700_000_000_000;
  const token = await createSessionToken('admin', secret, now, 3);
  assert.deepEqual(await verifySessionToken(token, secret, now + 1000), { user: 'admin', version: 3 });
  assert.equal(await verifySessionToken(token, secret, now + 8 * 3600 * 1000 + 1), null);
  assert.deepEqual(await verifySessionToken(await createSessionToken('admin', secret, now), secret, now + 1000), { user: 'admin', version: 0 });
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

test('password hashes round-trip and reject wrong or malformed input', async () => {
  const stored = await hashPassword('correct horse');
  assert.match(stored, /^pbkdf2\$100000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.equal(await verifyPassword('correct horse', stored), true);
  assert.equal(await verifyPassword('wrong', stored), false);
  assert.equal(await verifyPassword('correct horse', 'garbage'), false);
  assert.equal(await verifyPassword('correct horse', 'pbkdf2$abc$x$y'), false);
  assert.equal(await verifyPassword('correct horse', 'pbkdf2$100000$@@$@@'), false);
  assert.equal(await verifyPassword('correct horse', ''), false);
  assert.equal(await verifyPassword(12345678, stored), false);
});

test('the same password hashes differently each time', async () => {
  assert.notEqual(await hashPassword('same-password'), await hashPassword('same-password'));
});