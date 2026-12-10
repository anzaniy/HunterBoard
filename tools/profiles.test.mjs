import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProfile } from '../lib/profiles.mjs';
import { WEAPONS } from '../shared/profile-meta.mjs';

const base = { display_name: '', bio: '', hunter_rank: null, platform: '', main_weapon: '', discord: '', youtube: '', website: '', avatar: '' };
const check = (patch) => validateProfile({ ...base, ...patch });

test('accepts a full profile and trims text', () => {
  const result = check({
    display_name: '  Ace Hunter ', bio: ' Bow main ', hunter_rank: 120,
    platform: 'PlayStation 5', main_weapon: 'Bow', discord: ' @ace#1234 ',
    youtube: 'https://youtube.com/@ace', website: 'https://example.com',
    avatar: 'data:image/jpeg;base64,AAAA',
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.display_name, 'Ace Hunter');
  assert.equal(result.value.bio, 'Bow main');
  assert.equal(result.value.hunter_rank, 120);
  assert.equal(result.value.discord, 'ace#1234');
  assert.equal(result.value.avatar, 'data:image/jpeg;base64,AAAA');
});

test('empty profile is valid and uses null rank', () => {
  const result = validateProfile({});
  assert.equal(result.ok, true);
  assert.equal(result.value.hunter_rank, null);
  assert.equal(result.value.display_name, '');
});

test('rejects out-of-range and unknown values', () => {
  assert.equal(check({ hunter_rank: 0 }).error, 'hunter_rank_invalid');
  assert.equal(check({ hunter_rank: 1000 }).error, 'hunter_rank_invalid');
  assert.equal(check({ hunter_rank: 1.5 }).error, 'hunter_rank_invalid');
  assert.equal(check({ platform: 'Switch' }).error, 'platform_invalid');
  assert.equal(check({ main_weapon: 'Nunchaku' }).error, 'main_weapon_invalid');
  assert.equal(check({ display_name: 'x'.repeat(41) }).error, 'display_name_invalid');
  assert.equal(check({ bio: 'x'.repeat(401) }).error, 'bio_invalid');
  assert.equal(check({ discord: 'has space' }).error, 'discord_invalid');
});

test('links must be http(s) and avatars must be raster data URLs', () => {
  assert.equal(check({ website: 'javascript:alert(1)' }).error, 'link_invalid');
  assert.equal(check({ youtube: 'ftp://example.com' }).error, 'link_invalid');
  assert.equal(check({ avatar: 'data:image/svg+xml;base64,AAAA' }).error, 'avatar_invalid');
  assert.equal(check({ avatar: 'https://example.com/a.png' }).error, 'avatar_invalid');
  assert.equal(check({ avatar: `data:image/jpeg;base64,${'A'.repeat(140001)}` }).error, 'avatar_too_large');
  assert.deepEqual(WEAPONS.length, 14);
});