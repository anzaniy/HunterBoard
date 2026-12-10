import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUsername, validateUsername, validatePassword } from '../lib/accounts.mjs';
import { pageKey, commentPageAllowed, validateComment } from '../lib/comments.mjs';

test('usernames normalize to lowercase and enforce 3-32 characters', () => {
  assert.equal(normalizeUsername('  Hunter_01 '), 'hunter_01');
  assert.deepEqual(validateUsername('  Hunter_01 '), { ok: true, value: 'hunter_01' });
  assert.equal(validateUsername('ab').ok, false);
  assert.equal(validateUsername('bad name').ok, false);
  assert.equal(validateUsername('x'.repeat(33)).ok, false);
  assert.equal(validateUsername('ok_1').ok, true);
});

test('passwords require 8-200 characters', () => {
  assert.equal(validatePassword('1234567').ok, false);
  assert.deepEqual(validatePassword('12345678'), { ok: true, value: '12345678' });
  assert.equal(validatePassword('x'.repeat(201)).ok, false);
  assert.equal(validatePassword(12345678).ok, false);
});

test('clean URLs and file paths normalize to the same page key', () => {
  assert.equal(pageKey('/wilds/'), 'wilds/index.html');
  assert.equal(pageKey('/wilds/index.html'), 'wilds/index.html');
  assert.equal(pageKey('/wilds/builds'), 'wilds/builds.html');
  assert.equal(pageKey('/wilds/tutorials/quematrice'), 'wilds/tutorials/quematrice.html');
  assert.equal(pageKey('/wilds/tutorials/quematrice/'), 'wilds/tutorials/quematrice.html');
  assert.equal(pageKey('/'), 'index.html');
  assert.equal(pageKey('/wilds/builds?x=1#top'), 'wilds/builds.html');
});

test('only content pages may hold comments', () => {
  for (const page of ['/wilds/', '/wilds/builds', '/wilds/tutorials/quematrice', '/wilds/tutorials/arkveld']) {
    assert.equal(commentPageAllowed(page), true, page);
  }
  for (const page of ['/', '/about.html', '/contact', '/privacy', '/credits', '/wilds/tutorials', '/wilds/tutorials/index', '/wilds/tutorials/../index', '/wilds/buildsX']) {
    assert.equal(commentPageAllowed(page), false, page);
  }
});

test('comment bodies are trimmed, non-empty and at most 1500 characters', () => {
  assert.deepEqual(validateComment('  hi  '), { ok: true, value: 'hi' });
  assert.equal(validateComment('   ').ok, false);
  assert.equal(validateComment(42).ok, false);
  assert.equal(validateComment('x'.repeat(1501)).ok, false);
  assert.equal(validateComment('x'.repeat(1500)).ok, true);
});