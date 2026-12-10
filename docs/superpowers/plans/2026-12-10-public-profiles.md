# Public Profiles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Every account gets an editable public profile at `/u/?u=<username>` with display name, bio, avatar, Hunter Rank, platform, main weapon, and links.

**Architecture:** Profile fields are columns on `users` (migration `0004`). `shared/profile-meta.mjs` holds the allowed values and limits; `lib/profiles.mjs` validates; the Pages Function exposes `GET /api/profiles/<username>` and `PUT /api/profile`; a new static page renders and edits.

**Tech Stack:** Vanilla JS (ES modules), CSS tokens, D1, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-10-public-profiles-design.md`

## Global Constraints

- No npm dependencies and no build step. Public copy English; admin copy Indonesian.
- Only `/api/*` goes through Functions (`_routes.json` unchanged).
- User text is never inserted with raw `innerHTML`; avatars only `image/jpeg|png|webp` data URLs.
- Existing accounts render with empty fields; display name falls back to username.
- `BODY_LIMIT` stays 4 KB for every route except `PUT /profile` (200 KB).

---

### Task 1: Profile metadata + validation (TDD)

**Files:** create `shared/profile-meta.mjs`, `lib/profiles.mjs`, `tools/profiles.test.mjs`.

**Interfaces:**
- `shared/profile-meta.mjs` exports `LIMITS = { displayName: 40, bio: 400, rankMin: 1, rankMax: 999, discord: 40, link: 200, avatar: 140000 }`, `PLATFORMS = ['PC', 'PlayStation 5', 'Xbox Series X|S']`, `WEAPONS` (the 14 names from `wilds/builds-data.js`).
- `lib/profiles.mjs` exports `validateProfile(body) -> { ok: true, value } | { ok: false, error }`. `value` keys: `display_name, bio, hunter_rank, platform, main_weapon, discord, youtube, website, avatar`.

- [ ] **Step 1: Write `tools/profiles.test.mjs`**

```js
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
```

- [ ] **Step 2: Run it, expect FAIL** (`node --test tools/profiles.test.mjs`).

- [ ] **Step 3: Write `shared/profile-meta.mjs`** with the three exports above, then `lib/profiles.mjs`:

```js
import { LIMITS, PLATFORMS, WEAPONS } from '../shared/profile-meta.mjs';

const AVATAR = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const DISCORD = /^[A-Za-z0-9._#-]*$/;
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

function httpLink(value) {
  if (!value) return true;
  if (value.length > LIMITS.link) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateProfile(body) {
  const data = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const displayName = clean(data.display_name);
  if (displayName.length > LIMITS.displayName) return { ok: false, error: 'display_name_invalid' };
  const bio = clean(data.bio);
  if (bio.length > LIMITS.bio) return { ok: false, error: 'bio_invalid' };

  let hunterRank = null;
  if (data.hunter_rank !== null && data.hunter_rank !== undefined && data.hunter_rank !== '') {
    const rank = Number(data.hunter_rank);
    if (!Number.isInteger(rank) || rank < LIMITS.rankMin || rank > LIMITS.rankMax) return { ok: false, error: 'hunter_rank_invalid' };
    hunterRank = rank;
  }

  const platform = clean(data.platform);
  if (platform && !PLATFORMS.includes(platform)) return { ok: false, error: 'platform_invalid' };
  const weapon = clean(data.main_weapon);
  if (weapon && !WEAPONS.includes(weapon)) return { ok: false, error: 'main_weapon_invalid' };

  const discord = clean(data.discord).replace(/^@/, '');
  if (discord.length > LIMITS.discord || !DISCORD.test(discord)) return { ok: false, error: 'discord_invalid' };
  const youtube = clean(data.youtube);
  const website = clean(data.website);
  if (!httpLink(youtube) || !httpLink(website)) return { ok: false, error: 'link_invalid' };

  const avatar = typeof data.avatar === 'string' ? data.avatar.trim() : '';
  if (avatar && !AVATAR.test(avatar)) return { ok: false, error: 'avatar_invalid' };
  if (avatar.length > LIMITS.avatar) return { ok: false, error: 'avatar_too_large' };

  return {
    ok: true,
    value: { display_name: displayName, bio, hunter_rank: hunterRank, platform, main_weapon: weapon, discord, youtube, website, avatar },
  };
}
```

- [ ] **Step 4: Run tests, expect PASS (4 tests).**
- [ ] **Step 5: Commit** `feat: add profile field validation`.

---

### Task 2: Migration + API routes + integration tests

**Files:** create `migrations/0004_profiles.sql`; modify `functions/api/[[path]].js`, `tools/api.test.mjs`.

- [ ] **Step 1: `migrations/0004_profiles.sql`** exactly as the spec's data model (10 `ALTER TABLE users ADD COLUMN` lines).
- [ ] **Step 2: Harness** — in `tools/api.test.mjs` read `0004_profiles.sql` and `sqlite.exec` it in `makeDb()`.
- [ ] **Step 3: API** — import `validateProfile`; change `readJson(request, limit = BODY_LIMIT)`; add `PROFILE_BODY_LIMIT = 200000`; add `publicProfile(row)`; add routes before `path.startsWith('admin/')`:

```js
if (method === 'GET' && path.startsWith('profiles/')) {
  if (!db) return json({ error: 'not_configured' }, 503);
  const username = normalizeUsername(path.slice('profiles/'.length));
  const row = await db.prepare('SELECT username, is_admin, display_name, bio, hunter_rank, platform, main_weapon, discord, youtube, website, avatar FROM users WHERE username = ?').bind(username).first();
  return row ? json({ profile: publicProfile(row) }) : json({ error: 'profile_not_found' }, 404);
}

if (method === 'PUT' && path === 'profile') {
  if (!db) return json({ error: 'not_configured' }, 503);
  const row = await currentSession(request, env);
  if (!row) return json({ error: 'unauthorized' }, 401);
  const parsed = await readJson(request, PROFILE_BODY_LIMIT);
  if (parsed.error) return parsed.error;
  const valid = validateProfile(parsed.body);
  if (!valid.ok) return json({ error: valid.error }, 400);
  const p = valid.value;
  await db.prepare(`UPDATE users SET display_name = ?, bio = ?, hunter_rank = ?, platform = ?, main_weapon = ?,
      discord = ?, youtube = ?, website = ?, avatar = ?, profile_updated_at = datetime('now') WHERE username = ?`)
    .bind(p.display_name, p.bio, p.hunter_rank, p.platform, p.main_weapon, p.discord, p.youtube, p.website, p.avatar, row.username).run();
  const updated = await db.prepare('SELECT username, is_admin, display_name, bio, hunter_rank, platform, main_weapon, discord, youtube, website, avatar FROM users WHERE username = ?').bind(row.username).first();
  return json({ profile: publicProfile(updated) });
}
```

`publicProfile(row)` returns the spec's shape, `is_admin: Boolean(row.is_admin)`, `hunter_rank: row.hunter_rank ?? null`.

- [ ] **Step 4: Integration test** in `api.test.mjs` (signup `hunter`, GET 404 unknown, 401 PUT, full save, uppercase GET reflects it, invalid cases 400, oversized avatar 400).
- [ ] **Step 5: Apply locally** `npx wrangler d1 execute hunterboard --local --file migrations/0004_profiles.sql`.
- [ ] **Step 6: Run suite, commit** `feat: add profile columns and profile API`.

---

### Task 3: Profile page `/u/`

**Files:** create `u/index.html`, `u/profile.css`, `u/profile.js`.

- [ ] **Step 1:** Shell page: same `topbar` markup as root pages (brand, game-switch, topnav), `shared/styles.css`, `shared/site.css`, `shared/account.css`, `u/profile.css`, `<main class="profile-main" id="profile">`, then `shared/account.js` before `u/profile.js` (`type="module"`).
- [ ] **Step 2:** `profile.js` reads `?u=`, fetches the profile and the session, renders read view with `esc`, links names, shows `EDIT PROFILE` only for the owner, listens to `hb:account`.
- [ ] **Step 3:** Edit form posts `PUT /api/profile`; avatar file → 256×256 JPEG data URL (quality 0.85, 0.7 fallback; reject > 140 000 chars); `REMOVE PHOTO` clears it; save re-renders and shows “Profile saved.”
- [ ] **Step 4:** `profile.css` — `profile-main` width/padding, `.profile-card` two-column (avatar + identity) collapsing < 720 px, `.profile-avatar img` square, `.profile-facts` chips, form grid.
- [ ] **Step 5: Verify in browser** logged out and as owner at 1280 px and 390 px; no console errors.
- [ ] **Step 6: Commit** `feat: add the public profile page`.

---

### Task 4: Links + docs

**Files:** `shared/account.js`, `shared/comments.js`, `shared/comments.css`, `admin/admin.js`, `README.md`.

- [ ] **Step 1:** `account.js` — the username is an `<a class="account-name" href="/u/?u=<encoded>">`.
- [ ] **Step 2:** `comments.js` — the author name is an `<a class="comment-name" href="/u/?u=<encoded>">`; add matching CSS.
- [ ] **Step 3:** `admin/admin.js` — account usernames link to the profile in a new tab.
- [ ] **Step 4:** README — migration `0004` in both setup steps, `shared/profile-meta.mjs`, `lib/profiles.mjs`, `/u/` page, and the new test file in the test command.
- [ ] **Step 5: Run the full suite** and commit `docs: document public profiles`.

---

## Verification

`node --test tools/quests.test.mjs tools/auth.test.mjs tools/accounts.test.mjs tools/profiles.test.mjs tools/stats.test.mjs tools/api.test.mjs` plus a headless Chrome pass over: read profile logged out, owner edit (all fields + avatar), reload persistence, unknown user 404 state, mobile layout, and the home page topbar link.