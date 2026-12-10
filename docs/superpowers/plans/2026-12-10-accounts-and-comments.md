# Accounts and Comments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add admin-managed accounts, public signup, and page comments (on content pages only) to Hunter Board, reusing the existing D1 + Pages Function + cookie session.

**Architecture:** One `users` table and one `comments` table in D1. Login/signup/logout/session move to `/api/auth/*`; the existing admin routes gain an admin-flag guard. Comments are a public read + authenticated write API; a vanilla-JS widget renders them on the three content page types.

**Tech Stack:** Cloudflare Pages Functions, D1 (SQLite), ES modules, `node --test` + `node:sqlite`.

**Spec:** `docs/superpowers/specs/2026-12-10-accounts-and-comments-design.md`

## Global Constraints

- No npm dependencies and no build step. Vanilla JS, `lib/*.mjs`, one Pages Function.
- Public site copy is English; `/admin` copy is Indonesian.
- `_routes.json` stays as-is: only `/api/*` invokes Functions.
- Commentable pages exactly: `wilds/index.html`, `wilds/builds.html`, `wilds/tutorials/<slug>.html`. Nothing else.
- Comment body: trimmed, 1–1500 characters, plain text, escaped where rendered. 1 comment per 30 s per username. Read limit 100.
- Accounts: username lowercase 3–32 chars `[a-z0-9_-]`, password 8–200 chars. No email, no verification, no self-service reset.
- Passwords: PBKDF2-HMAC-SHA256, 210 000 iterations, 16-byte salt, 32-byte output, stored as `pbkdf2$<iterations>$<salt_b64url>$<hash_b64url>`.
- Session: HMAC-SHA256 cookie `hb_session`, 8 h, `HttpOnly`, `SameSite=Lax`, `Secure` only on https.
- Admin UI is reachable at `/admin`; a logged-in non-admin gets 403 from `/api/admin/*`.
- Comments appear immediately; admin delete only. Disabled users keep their comments.
- Every migration is applied locally with `npx wrangler d1 execute hunterboard --local --file <file>`; never pass `--d1` to `wrangler pages dev`.
- Tests: `node --test tools/quests.test.mjs tools/auth.test.mjs tools/accounts.test.mjs tools/api.test.mjs`.

## Review Focus

These are the spec's implied failure modes, each pinned by a task test or check:

1. **Clean URLs vs file paths.** Production serves `/wilds/`, `/wilds/builds`, `/wilds/tutorials/quematrice`; the allowlist uses `wilds/index.html` etc. The page key must normalize identically for read and write, or comments silently 400 in production while working locally. → Task 2 + Task 4.
2. **Live cookie after disable/demote.** A disabled account or demoted admin holding a valid 8 h token must lose access on the next request (session, comments, admin). → Task 3.
3. **Env ignored after bootstrap.** Changing `ADMIN_PASSWORD` in the dashboard after the first admin row exists must not change the working password; reset happens in `/admin`. → Task 3.
4. **Corrupt or hostile credentials.** A malformed stored hash, non-string username/password, or unknown iteration count must produce 401/400, never 500 and never a pass. → Task 1 + Task 3.
5. **No stored XSS.** A comment body or username containing HTML (`<img onerror=…>`) must render as text on the public page and in the admin table. → Task 6 (escaping) + Task 7 (browser check).

---

### Task 1: Migration and password hashing

**Files:**
- Create: `migrations/0003_accounts_comments.sql`
- Modify: `lib/auth.mjs`
- Test: `tools/auth.test.mjs`

**Interfaces:**
- Produces: `hashPassword(password: string) -> Promise<string>`, `verifyPassword(password: string, stored: string) -> Promise<boolean>`, `PBKDF2_ITERATIONS = 210000`.
- Produces tables `users(username PK, password_hash, is_admin, disabled, created_at)` and `comments(id PK, page, username, body, created_at, deleted)`.

- [ ] **Step 1: Write the migration**

```sql
-- Accounts and page comments.
CREATE TABLE IF NOT EXISTS users (
  username      TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  is_admin      INTEGER NOT NULL DEFAULT 0,
  disabled      INTEGER NOT NULL DEFAULT 0,
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  page       TEXT NOT NULL,
  username   TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS comments_page ON comments (page, id DESC);
```

- [ ] **Step 2: Write the failing tests in `tools/auth.test.mjs`**

```js
import { hashPassword, verifyPassword } from '../lib/auth.mjs';

test('password hashes round-trip and reject wrong or malformed input', async () => {
  const stored = await hashPassword('correct horse');
  assert.match(stored, /^pbkdf2\$210000\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.equal(await verifyPassword('correct horse', stored), true);
  assert.equal(await verifyPassword('wrong', stored), false);
  assert.equal(await verifyPassword('correct horse', 'garbage'), false);
  assert.equal(await verifyPassword('correct horse', 'pbkdf2$abc$x$y'), false);
  assert.equal(await verifyPassword('correct horse', 'pbkdf2$210000$@@$@@'), false);
  assert.equal(await verifyPassword('correct horse', ''), false);
  assert.equal(await verifyPassword(12345678, stored), false);
});

test('the same password hashes differently each time', async () => {
  assert.notEqual(await hashPassword('same-password'), await hashPassword('same-password'));
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test tools/auth.test.mjs`
Expected: FAIL — `hashPassword` is not exported.

- [ ] **Step 4: Implement in `lib/auth.mjs`**

Add `export const PBKDF2_ITERATIONS = 210_000;`. In `hashPassword`, draw 16 random bytes with `crypto.getRandomValues`, import the password as a raw PBKDF2 key, `deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, key, 256)`, and return `pbkdf2$<iterations>$<toBase64Url(salt)>$<toBase64Url(hash)>`. In `verifyPassword`, parse exactly four `$` parts, reject a non-integer iteration count below 1 or above 1 000 000, decode salt and hash in a `try`, re-derive with the stored iteration count, and compare with `safeEqual` on the base64url strings; any throw returns `false`. Also rename the cookie to `hb_session` in `sessionCookie` and `clearCookie`.

- [ ] **Step 5: Apply the migration locally**

Run: `npx wrangler d1 execute hunterboard --local --file migrations/0003_accounts_comments.sql`
Expected: table creation succeeds (idempotent `IF NOT EXISTS`).

- [ ] **Step 6: Run the tests and commit**

Run: `node --test tools/auth.test.mjs`
Expected: PASS (5 tests total in this file).

```bash
git add migrations/0003_accounts_comments.sql lib/auth.mjs tools/auth.test.mjs
git commit -m "feat: add accounts schema and password hashing"
```

---

### Task 2: Username, password, comment and page validation

**Files:**
- Create: `lib/accounts.mjs`, `lib/comments.mjs`
- Test: `tools/accounts.test.mjs`

**Interfaces:**
- Produces: `normalizeUsername(value) -> string`, `validateUsername(value) -> { ok: true, value } | { ok: false, error: 'invalid_username' }`.
- Produces: `validatePassword(value) -> { ok: true, value } | { ok: false, error: 'invalid_password' }`.
- Produces: `pageKey(pathname) -> string`, `commentPageAllowed(pathname) -> boolean`, `validateComment(value) -> { ok: true, value } | { ok: false, error: 'invalid_comment' }`, `COMMENT_MAX = 1500`.

- [ ] **Step 1: Write the failing tests in `tools/accounts.test.mjs`**

```js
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
  for (const page of ['/', '/about.html', '/contact', '/privacy', '/credits', '/wilds/tutorials', '/wilds/tutorials/../index', '/wilds/buildsX']) {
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tools/accounts.test.mjs`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement `lib/accounts.mjs`**

`normalizeUsername` trims and lowercases. `validateUsername` returns the normalized value only if it matches `/^[a-z0-9_-]{3,32}$/`. `validatePassword` accepts only a string of length 8–200 and returns it unchanged (do not trim passwords); non-strings fail.

- [ ] **Step 4: Implement `lib/comments.mjs`**

`pageKey` strips the query/hash, leading and trailing slashes, returns `index.html` for an empty path, and appends `.html` when the last segment has no extension. Do not resolve `..`; the allowlist rejects it. `commentPageAllowed` is true for exactly `wilds/index.html` and `wilds/builds.html`, or a match of `/^wilds\/tutorials\/[a-z0-9-]+\.html$/`. `validateComment` accepts a string, trims it, and requires length 1–1500.

- [ ] **Step 5: Run the tests and commit**

Run: `node --test tools/accounts.test.mjs`
Expected: PASS (5 tests).

```bash
git add lib/accounts.mjs lib/comments.mjs tools/accounts.test.mjs
git commit -m "feat: add account and comment validation"
```

---

### Task 3: Auth routes, bootstrap admin, and admin guard

**Files:**
- Modify: `functions/api/[[path]].js`
- Modify: `admin/admin.js`
- Test: `tools/api.test.mjs`

**Interfaces:**
- Produces routes: `POST /api/auth/login`, `POST /api/auth/signup`, `POST /api/auth/logout`, `GET /api/auth/session`.
- Produces: login/session/signup response `{ user: string, is_admin: boolean }`.
- Produces internal `requireAdmin(request, env) -> { name } | { error: Response }` (401 valid-less, 403 logged-in non-admin).
- Changes: `/api/admin/login|logout|session` are gone; `/api/admin/*` requires an enabled admin in `users`.

- [ ] **Step 1: Update the test harness first**

In `tools/api.test.mjs`: read `0003_accounts_comments.sql` and `exec` it inside `makeDb`; give `call` an optional `ip` that sets the `cf-connecting-ip` header; derive the route from `new URL(request.url).pathname.replace(/^\/api\//, '')` so a query string in `path` does not break route matching. Replace the `login` helper with:

```js
const login = async (e, username = 'admin', password = 'admin', ip) => {
  const response = await call(e, 'POST', 'auth/login', { body: { username, password }, ip });
  return response.headers.get('set-cookie')?.split(';')[0] ?? null;
};

const signup = async (e, username, password, ip) => {
  const response = await call(e, 'POST', 'auth/signup', { body: { username, password }, ip });
  return { status: response.status, json: response.json, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
};
```

Swap `admin/login`, `admin/session`, `admin/logout` for `auth/...` in existing tests. Keep the `admin/*` authorization matrix as-is.

- [ ] **Step 2: Add the failing auth tests**

```js
test('the env pair bootstraps exactly one admin and is then ignored', async () => {
  const e = env();
  assert.equal((await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'admin' } })).status, 200);
  e.ADMIN_PASSWORD = 'changed-in-dashboard';
  assert.equal((await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'changed-in-dashboard' } })).status, 401);
  assert.equal((await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'admin' } })).status, 200);
});

test('signup creates a non-admin, rejects duplicates and short passwords', async () => {
  const e = env();
  const created = await signup(e, '  Hunter_01 ', 'password123', '10.0.0.1');
  assert.equal(created.status, 201);
  assert.deepEqual(created.json, { user: 'hunter_01', is_admin: false });
  assert.equal((await signup(e, 'hunter_01', 'password123', '10.0.0.2')).status, 409);
  assert.equal((await signup(e, 'shorty', '1234567', '10.0.0.3')).status, 400);
  assert.equal((await call(e, 'GET', 'auth/session', { cookie: created.cookie })).json.is_admin, false);
});

test('signup is rate limited per IP', async () => {
  const e = env();
  for (let i = 0; i < 5; i += 1) assert.equal((await signup(e, `user${i}`, 'password123', '10.1.1.1')).status, 201);
  assert.equal((await signup(e, 'user9', 'password123', '10.1.1.1')).status, 429);
});

test('a valid non-admin session is forbidden on admin routes', async () => {
  const e = env();
  const { cookie } = await signup(e, 'reader', 'password123', '10.0.0.4');
  assert.equal((await call(e, 'GET', 'admin/quests', { cookie })).status, 403);
  assert.equal((await call(e, 'GET', 'admin/users', { cookie })).status, 403);
});

test('disabling an account kills its live session on the next request', async () => {
  const e = env();
  const { cookie } = await signup(e, 'reader', 'password123', '10.0.0.5');
  e.DB.exec("UPDATE users SET disabled = 1 WHERE username = 'reader'");

  assert.equal((await call(e, 'GET', 'auth/session', { cookie })).status, 401);
  assert.equal(await login(e, 'reader', 'password123'), null);
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `node --test tools/api.test.mjs`
Expected: FAIL — `auth/login` is 404, duplicate cookie name, missing admin guard.

- [ ] **Step 4: Implement the auth block in `functions/api/[[path]].js`**

Order the routes so public reads stay first, then `auth/*`, then the `admin/*` guard. Implement:

- `sessionName(request, env)` reads `hb_session` and verifies the token.
- `activeUser(db, name)` returns the `users` row where `username = ? AND disabled = 0`, else `null`.
- `requireAdmin` builds on both and returns 401 when there is no valid token, 403 when the row is missing/disabled/non-admin, otherwise `{ name }`.
- `POST auth/login`: take the per-IP 5/10 min limiter that already exists. Require `env.SESSION_SECRET`; if missing return 503 `not_configured`. If no row with `is_admin = 1` exists, require the env pair and match it with `safeEqual`; then upsert that admin with `ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, is_admin = 1, disabled = 0`, using `normalizeUsername(env.ADMIN_USER)` as the name. In every other case look the user up and reject `disabled = 1` or a bad `verifyPassword`. On failure record the attempt, wait 400 ms, return 401 `invalid_credentials`. On success clear the limiter and set the `hb_session` cookie. Respond `{ user, is_admin }`.
- `POST auth/signup`: same limiter style but 5/10 min per IP with a separate `Map`; validate username and password with `lib/accounts.mjs`; insert with `is_admin = 0`; a UNIQUE failure returns 409 `username_taken`; set the cookie and return `{ user, is_admin: false }` with 201.
- `POST auth/logout`: clear the cookie.
- `GET auth/session`: 401 without a valid, enabled user; otherwise `{ user, is_admin }` from the row.
- Login, signup and session all require `env.DB` and `env.SESSION_SECRET`; otherwise answer 503 `not_configured`.
- Replace `path.startsWith('admin/')`'s `requireUser` with `requireAdmin`, and use its returned name for `saved_by`.

Names are stored lowercase; `readCookie(..., 'hb_session')` is the only cookie read.

- [ ] **Step 5: Update `admin/admin.js` for the new endpoints**

Change every `api('admin/login' | 'admin/session' | 'admin/logout')` to `api('auth/...')`. In `boot()`, store the whole session response: if `is_admin` is false, show a small Indonesian panel (“Akun ini bukan admin. Keluar lalu masuk dengan akun admin.”) with the existing logout button instead of the dashboard. In `api()`, treat 401 by `showLogin('Sesi berakhir. Silakan masuk lagi.')`; a 403 also returns to the no-access panel. Keep the login error copy and the 429 copy.

- [ ] **Step 6: Run the tests and commit**

Run: `node --test tools/auth.test.mjs tools/accounts.test.mjs tools/api.test.mjs`
Expected: PASS. Existing quest/stat tests unchanged and green.

```bash
git add functions/api/[[path]].js admin/admin.js tools/api.test.mjs
git commit -m "feat: add account auth routes and admin guard"
```

---

### Task 4: Comments API

**Files:**
- Modify: `functions/api/[[path]].js`
- Test: `tools/api.test.mjs`

**Interfaces:**
- Produces: `GET /api/comments?page=<path>` → `{ items: [{ id, username, body, created_at }] }`, newest first, max 100.
- Produces: `POST /api/comments` `{ page, body }` → 201 `{ ok: true }`; 401 without an enabled session; 400 invalid page/body; 429 within 30 s.
- Page keys are stored normalized via `pageKey`.

- [ ] **Step 1: Add the failing comment tests**

```js
test('comments read publicly, write only when logged in, and normalize page keys', async () => {
  const e = env();
  const { cookie } = await signup(e, 'commenter', 'password123', '10.2.0.1');

  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'anon' } })).status, 401);
  assert.equal((await call(e, 'GET', 'comments', {})).status, 400); // no page
  assert.equal((await call(e, 'GET', 'comments?page=/about.html')).status, 400);

  const post = await call(e, 'POST', 'comments', { body: { page: '/wilds/tutorials/quematrice', body: '  <b>tip</b>  ' }, cookie });
  assert.equal(post.status, 201);

  const list = await call(e, 'GET', 'comments?page=/wilds/tutorials/quematrice.html');
  assert.equal(list.status, 200);
  assert.equal(list.json.items.length, 1);
  assert.equal(list.json.items[0].username, 'commenter');
  assert.equal(list.json.items[0].body, '<b>tip</b>');

  e.DB.exec("UPDATE users SET disabled = 1 WHERE username = 'commenter'");
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'later' }, cookie })).status, 401);
});

test('comment length, rate limit and session rules hold', async () => {
  const e = env();
  const { cookie } = await signup(e, 'fast', 'password123', '10.2.0.2');
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'x'.repeat(1501) }, cookie })).status, 400);
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'first' }, cookie })).status, 201);
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'second' }, cookie })).status, 429);
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/', body: 'root' }, cookie })).status, 400);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tools/api.test.mjs`
Expected: FAIL — `comments` returns 404.

- [ ] **Step 3: Implement the two routes**

`GET comments`: require a `page` query string, run `commentPageAllowed`; otherwise 400 `invalid_page`. Return `SELECT id, username, body, created_at FROM comments WHERE page = ? AND deleted = 0 ORDER BY id DESC LIMIT 100` using `pageKey(page)`.

`POST comments`: `activeUser` first (401), then `readJson`, `commentPageAllowed` + `validateComment` (400 `invalid_page` / `invalid_comment`), then the 30 s map keyed by username (`comment:<username>`, prune stale entries); a hit returns 429 `too_fast`. Insert the normalized page and trimmed body, return 201 `{ ok: true }`. Add the same per-isolate `shortcut:` comment used by the login limiter.

- [ ] **Step 4: Run the tests and commit**

Run: `node --test tools/api.test.mjs`
Expected: PASS.

```bash
git add functions/api/[[path]].js tools/api.test.mjs
git commit -m "feat: add page comments API"
```

---

### Task 5: Admin accounts and moderation API

**Files:**
- Modify: `functions/api/[[path]].js`
- Test: `tools/api.test.mjs`

**Interfaces:**
- Produces: `GET /api/admin/users` → `{ items: [{ username, is_admin, disabled, created_at }] }`.
- Produces: `POST /api/admin/users` `{ username, password, is_admin }` → 201; 400 invalid; 409 duplicate.
- Produces: `PUT /api/admin/users/:username` `{ password?, is_admin?, disabled? }` → `{ ok: true }`; 404 unknown; 409 `last_admin`.
- Produces: `GET /api/admin/comments?page=<optional>` → newest 100 across pages; `DELETE /api/admin/comments/:id` → `{ ok: true }` (soft delete).

- [ ] **Step 1: Add the failing tests**

```js
test('admin creates, re-passwords, disables and re-enables an account', async () => {
  const e = env();
  const adminCookie = await login(e);
  assert.equal((await call(e, 'POST', 'admin/users', { body: { username: 'Player_2', password: 'password123' }, cookie: adminCookie })).status, 201);
  assert.deepEqual((await call(e, 'GET', 'admin/users', { cookie: adminCookie })).json.items.map((u) => u.username).sort(), ['admin', 'player_2']);

  assert.equal((await call(e, 'PUT', 'admin/users/player_2', { body: { password: 'newpassword1' }, cookie: adminCookie })).status, 200);
  assert.equal(await login(e, 'player_2', 'password123', '10.3.0.1'), null);
  assert.ok(await login(e, 'player_2', 'newpassword1', '10.3.0.2'));

  assert.equal((await call(e, 'PUT', 'admin/users/player_2', { body: { disabled: true }, cookie: adminCookie })).status, 200);
  assert.equal(await login(e, 'player_2', 'newpassword1', '10.3.0.3'), null);
  assert.equal((await call(e, 'PUT', 'admin/users/player_2', { body: { disabled: false }, cookie: adminCookie })).status, 200);
  assert.ok(await login(e, 'player_2', 'newpassword1', '10.3.0.4'));
});

test('the last enabled admin cannot disable or demote itself', async () => {
  const e = env();
  const cookie = await login(e);
  assert.equal((await call(e, 'PUT', 'admin/users/admin', { body: { disabled: true }, cookie })).status, 409);
  assert.equal((await call(e, 'PUT', 'admin/users/admin', { body: { is_admin: false }, cookie })).status, 409);
});

test('a demoted admin loses admin routes with the same cookie', async () => {
  const e = env();
  const cookie = await login(e);
  await call(e, 'POST', 'admin/users', { body: { username: 'admin2', password: 'password123', is_admin: true }, cookie });
  await call(e, 'PUT', 'admin/users/admin', { body: { is_admin: false }, cookie });
  assert.equal((await call(e, 'GET', 'admin/quests', { cookie })).status, 403);
  assert.equal((await call(e, 'GET', 'admin/users', { cookie })).status, 403);
});

test('admin lists and deletes comments; non-admins cannot', async () => {
  const e = env();
  const adminCookie = await login(e);
  const { cookie } = await signup(e, 'talker', 'password123', '10.3.0.5');
  await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'hello' }, cookie });

  const list = await call(e, 'GET', 'admin/comments', { cookie: adminCookie });
  assert.equal(list.json.items.length, 1);
  assert.equal(list.json.items[0].page, 'wilds/builds.html');
  const id = list.json.items[0].id;

  assert.equal((await call(e, 'DELETE', `admin/comments/${id}`, { cookie })).status, 403);
  assert.equal((await call(e, 'DELETE', `admin/comments/${id}`, { cookie: adminCookie })).status, 200);
  assert.equal((await call(e, 'GET', 'comments?page=/wilds/builds')).json.items.length, 0);
  assert.equal((await call(e, 'DELETE', `admin/comments/${id}`, { cookie: adminCookie })).status, 404);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tools/api.test.mjs`
Expected: FAIL — `admin/users` and `admin/comments` are 404.

- [ ] **Step 3: Implement inside the existing `admin/` guard**

`GET users`: select the four columns ordered by `username`.

`POST users`: validate with `lib/accounts.mjs`, hash, insert; catch the UNIQUE error and return 409 `username_taken`.

`PUT users/:username`: parse the path with `/^admin\/users\/([^/]+)$/`; load the row (404 if missing); build `SET` clauses only from fields present (`password` validated + rehashed, `is_admin` boolean, `disabled` boolean); if the target is the only row with `is_admin = 1 AND disabled = 0` and the change would clear either, return 409 `last_admin`; run the update.

`GET admin/comments`: optional `page` filter (normalize with `pageKey`), `deleted = 0`, `ORDER BY id DESC LIMIT 100`, include `id, page, username, body, created_at`.

`DELETE admin/comments/:id`: `UPDATE comments SET deleted = 1 WHERE id = ? AND deleted = 0`; zero changes → 404.

- [ ] **Step 4: Run the tests and commit**

Run: `node --test tools/api.test.mjs`
Expected: PASS.

```bash
git add functions/api/[[path]].js tools/api.test.mjs
git commit -m "feat: add admin account and comment management API"
```

---

### Task 6: Admin UI for Akun and Komentar

**Files:**
- Modify: `admin/admin.js`
- Modify: `admin/admin.css` (only if the existing table/form classes do not fit)

**Interfaces:**
- Consumes: the routes from Tasks 3 and 5; `esc()` already exists in `admin.js`.
- Produces: `state.view` values `accounts` and `comments`, plus `loadComments()`.

- [ ] **Step 1: Add navigation and state**

Extend `nav()` with `AKUN` and `KOMENTAR (${state.comments.length})`; add `state.users = []` and `state.comments = []`. Load users inside `refresh()` with `api('admin/users')`. Fetch comments only when the Komentar view opens.

- [ ] **Step 2: Build the Akun view**

Render a table (username, peran admin/user, status aktif/nonaktif, dibuat) and an inline add form (username, password, checkbox admin, TAMBAH). Each row gets:

- `ATUR PASSWORD` → `prompt('Password baru (minimal 8 karakter):')` → `PUT admin/users/<username>` `{ password }`.
- `NONAKTIFKAN` / `AKTIFKAN` → `PUT` `{ disabled: true|false }`, with a `confirm()` for disabling.

All rendered values go through `esc()`. Error mapping: 409 `username_taken` → “Username sudah dipakai.”, 409 `last_admin` → “Admin terakhir tidak bisa dinonaktifkan.”, 400 → “Periksa username (3–32, huruf kecil/angka/_/-) dan password (min. 8 karakter).”, else “Gagal menyimpan.”

- [ ] **Step 3: Build the Komentar view**

`loadComments()` calls `api('admin/comments')` once and stores the newest 100. Filter client-side with `state.commentPage` (`'ALL'` or an exact page). Render a page filter populated from the distinct pages of all stored items, then a table: page (link to `/${page}`), username, body (`esc`, `white-space: pre-wrap`), created, HAPUS (`confirm` → `DELETE admin/comments/<id>` → reload). Show “Belum ada komentar.” when the filter is empty.

- [ ] **Step 4: Verify and commit**

Run: `node --test tools/api.test.mjs` (the API the UI calls) and start the server:
`npx wrangler pages dev . --port 8788 --ip 127.0.0.1`.
Open `http://127.0.0.1:8788/admin/`, log in, add an account, reset its password, disable it, then open a public page as that account (or any signed-up account), post a comment, and confirm Komentar lists and deletes it. Restart the server after editing files (hot reload is unreliable here).

```bash
git add admin/admin.js admin/admin.css
git commit -m "feat: add account and comment views to admin"
```

---

### Task 7: Public comment widget on content pages

**Files:**
- Create: `shared/comments.js`, `shared/comments.css`
- Modify: `tools/tutorial-template.html`
- Modify: `wilds/index.html`, `wilds/builds.html`
- Regenerate: `wilds/tutorials/*.html` (34 files) with `node tools/build-tutorials.js`

**Interfaces:**
- Consumes: `GET/POST /api/comments`, `GET /api/auth/session`, `POST /api/auth/login|signup|logout`.
- Produces: a `<div id="comments"></div>` mount that the script fills.

- [ ] **Step 1: Write `shared/comments.js`**

An IIFE that returns early if `#comments` is absent. Use `fetch('/api/...', { credentials: 'same-origin' })`; treat a 401 session response as “logged out” rather than an error. State: `{ user: null, items: [] }`.

Render a `<section class="panel comments-panel">` with:

- heading `COMMENTS (${items.length})`;
- list of comments: `username`, formatted date (`new Date(value.replace(' ', 'T') + 'Z').toLocaleString('en-GB')`), body via `textContent` with `white-space: pre-wrap`; “No comments yet. Be the first.” when empty;
- logged out: username + password form with `LOG IN`, plus a link toggling a signup form (`CREATE ACCOUNT`, confirm password not required) and “No account? Create one.”;
- logged in: “Commenting as <b>name</b> · Log out”, a textarea (`maxlength="1500"`) and `POST COMMENT`.

Send `page: location.pathname`; the server normalizes it. After posting, clear the textarea and reload the list. Error copy: 401 → “Session expired. Log in again.” (and flip to logged out); 429 → “Too fast — wait a moment.”; 409 → “That username is taken.”; 400 → “Check your input.”; otherwise “Something went wrong. Try again.” Never insert user data with `innerHTML`.

- [ ] **Step 2: Write `shared/comments.css`**

Reuse the existing tokens (`--lime`, `--orange`, panel spacing, `.btn`). Style the list, meta line, body (`white-space: pre-wrap; overflow-wrap: anywhere`), form grid, and a two-column layout above 720 px. No new fonts or colors outside the tokens.

- [ ] **Step 3: Add the mount, stylesheet and script**

- `wilds/index.html`: before `</main>` add `<div id="comments"></div>`; in `<head>` add `<link rel="stylesheet" href="../shared/comments.css">`; before `</body>` add `<script src="../shared/comments.js" defer></script>`.
- `wilds/builds.html`: same, before `</main>` and with `../shared/...`.
- `tools/tutorial-template.html`: after the final `.cta-row`, before `</main>`, same mount; use `../../shared/comments.css` and `../../shared/comments.js`.
- Do not add the mount to `index.html`, `about`, `contact`, `privacy`, `credits`, `404`, `wilds/tutorials.html`, or any Outlanders page.

- [ ] **Step 4: Regenerate tutorials and verify scope**

Run: `node tools/build-tutorials.js`
Expected: `Built 34 tutorial pages.`

```powershell
(Get-ChildItem wilds\tutorials -Filter *.html).Count            # 34
(Select-String -Path wilds\tutorials\*.html -Pattern 'id="comments"').Count  # 34
(Select-String -Path *.html,wilds\*.html -Pattern 'id="comments"').Count     # 2
```

- [ ] **Step 5: Browser check**

Start `npx wrangler pages dev . --port 8788 --ip 127.0.0.1`, apply `0003` locally if not already done, then on `/wilds/tutorials/<slug>`:

1. sign up, post `<img src=x onerror=alert(1)>`, confirm it shows as literal text and no alert fires;
2. reload — the comment is still there and the textarea shows;
3. log out — textarea disappears, login form returns;
4. log in as admin in `/admin`, open Komentar, delete it, reload the page — it is gone;
5. open `/wilds/` and `/wilds/builds` — the widget works there too;
6. open `/about` — no widget.

- [ ] **Step 6: Commit**

```bash
git add shared/comments.js shared/comments.css wilds/index.html wilds/builds.html tools/tutorial-template.html wilds/tutorials
git commit -m "feat: add comment widget to content pages"
```

---

### Task 8: Privacy policy, README, and final verification

**Files:**
- Modify: `privacy.html`
- Modify: `README.md`

- [ ] **Step 1: Rewrite the privacy claims**

Update the meta/OG descriptions and the “short version”. Replace “No sign-up, no login, no profile, no comment system” and “No cookies” with the truth:

- An account is optional: username + password only, no email.
- Passwords are never stored in plain text; only a PBKDF2 hash is kept.
- One `hb_session` cookie exists only while logged in; it is `HttpOnly`, expires after 8 hours, and is not used for tracking.
- Comment text and the username are public and stored until an admin deletes the comment; disabling an account keeps its comments.
- No analytics, no advertising, no third-party tracking (unchanged).
- Board counter wording stays.
- “Your rights”/contact: deletion or password help via an admin/contact; account holders can ask for deletion.
- Children: signup is not directed at under-13s.
- Change the effective date to “10 DECEMBER 2026”.

- [ ] **Step 2: Update `README.md`**

- Structure tree: `shared/comments.js`, `shared/comments.css`, `lib/accounts.mjs`, `lib/comments.mjs`, `migrations/0003_accounts_comments.sql`, `tools/accounts.test.mjs`.
- Local run: add `npx wrangler d1 execute hunterboard --local --file migrations/0003_accounts_comments.sql`.
- Deploy setup: add the remote `0003` step before the seed; note that the env `ADMIN_USER`/`ADMIN_PASSWORD` pair only bootstraps the first admin and is ignored afterwards; password changes happen in `/admin → Akun`.
- Tests command: include `tools/accounts.test.mjs`.
- Admin section: document `/admin` → Akun (add, reset password, disable/enable) and Komentar (delete, filter by page); comments are public and unmoderated on arrival; signup is open.
- Editing content: add a “Comments and accounts” bullet.

- [ ] **Step 3: Run the full suite**

Run: `node --test tools/quests.test.mjs tools/auth.test.mjs tools/accounts.test.mjs tools/api.test.mjs`
Expected: PASS, zero failures.

- [ ] **Step 4: Commit**

```bash
git add privacy.html README.md
git commit -m "docs: document accounts, comments and the new privacy terms"
```