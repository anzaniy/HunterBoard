import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify, uniqueSlug, validateQuest } from '../lib/quests.mjs';

const base = () => ({ name: 'Hot on Their Tails', type: 'ASSIGNMENT', stars: 3, hr: 6,
  xp: 50, zenny: '', time: 50, objective: 'Hunt it', target: 'Quematrice',
  monsters: [{ name: 'Quematrice', hp: null }], unique: 'Quematrice materials',
  rewards: ['Quematrice materials'], source: 'https://mhwilds.kiranico.com/x' });

test('slug handles apostrophes, unicode and ×', () => {
  assert.equal(slugify("That Won't Work on Me!"), 'that-wont-work-on-me');
  assert.equal(slugify('Lala Barina ×2'), 'lala-barina-2');
  assert.equal(slugify('Daughters of Carabosse'), 'daughters-of-carabosse');
});

test('slug collisions get numeric suffixes', () => {
  assert.equal(uniqueSlug('hot', []), 'hot');
  assert.equal(uniqueSlug('hot', ['hot']), 'hot-2');
  assert.equal(uniqueSlug('hot', ['hot', 'hot-2']), 'hot-3');
});

test('empty xp/zenny become null, strings are trimmed', () => {
  const result = validateQuest(base());
  assert.equal(result.ok, true);
  assert.equal(result.data.zenny, null);
  assert.equal(result.data.xp, 50);
  assert.equal(result.data.note, null);
});

test('required fields are rejected with field errors', () => {
  for (const [patch, field] of [
    [{ name: '   ' }, 'name'], [{ type: 'FOO' }, 'type'],
    [{ time: '' }, 'time'], [{ xp: 'abc' }, 'xp'], [{ stars: 11 }, 'stars'],
  ]) {
    const result = validateQuest({ ...base(), ...patch });
    assert.equal(result.ok, false, field);
    assert.ok(result.errors[field], field);
  }
});

test('target-less gathering quests may have no monsters', () => {
  const result = validateQuest({ ...base(), target: '', monsters: [] });
  assert.equal(result.ok, true);
  assert.equal(result.data.monsters.length, 0);
});

test('unknown keys are dropped, known optional fields survive', () => {
  const result = validateQuest({ ...base(), junk: 1, note: 'keep me' });
  assert.equal(result.ok, true);
  assert.equal('junk' in result.data, false);
  assert.equal(result.data.note, 'keep me');
  assert.equal(result.data.monsters.length, 1);
});