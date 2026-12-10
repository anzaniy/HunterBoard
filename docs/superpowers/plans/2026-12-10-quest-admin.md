# Wilds Quest Admin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move Wilds quest data into Cloudflare D1 and add a password-protected `/admin` dashboard that creates, edits, soft-deletes and restores quests, with changes visible on the public board immediately.

**Architecture:** Pure helpers in `lib/*.mjs` (Node-testable, no dependencies). One Pages Function `functions/api/[[path]].js` serves a public read API and the session-protected admin API, using the `DB` D1 binding. The static `/admin` page is a thin client. `wilds/script.js` keeps all rendering and only changes where its quest array comes from.

**Tech Stack:** Cloudflare Pages Functions, D1 (SQLite), vanilla JS/CSS, Node 24 `node --test`, `npx wrangler` v4.

**Spec:** `docs/superpowers/specs/2026-12-10-quest-admin-design.md`

## Global Constraints

- No npm dependencies; no build step for the site. Only `npx wrangler` is run from the CLI.
- Public site stays static: `_routes.json` must include only `/api/*`.
- `wrangler.toml` is local-only — no `pages_build_output_dir`; the Cloudflare dashboard remains the source of truth for git deploys.
- Secrets (`ADMIN_USER`, `ADMIN_PASSWORD`, `SESSION_SECRET`) come from `env`; never committed. Local values live in `.dev.vars` (already gitignored).
- Admin UI copy is Indonesian; public page copy stays English.
- Quest record: `name` (unique, case-insensitive), `type` ∈ ASSIGNMENT|OPTIONAL|EVENT, `stars` 0–10, `hr` numeric, `xp`/`zenny` number|null, `time` required 1–60, `objective`, `target|null`, `monsters[]`, `unique|null`, `rewards[]`, `note|null`, `source|null`.

## Review Focus

- **Fetch failure / empty DB:** the public board must show an error state, never crash on `quests[0]`.
- **Cleared numbers:** `""` must become `null` (not `0`/`NaN`), and `time` cannot be cleared.
- **Unicode & quoting in names:** `That Won't Work on Me!`, `α`, `×` must survive slug, JSON, and SQL generation.
- **Auth boundaries:** missing, expired, or tampered cookies must get 401 on every admin endpoint; no credential may appear in served files.
- **Duplicate / renamed quests:** duplicate names rejected with 409; a rename must not change the slug.

---

### Task 1: Schema, local Wrangler config, routes

**Files:**
- Create: `migrations/0001_content.sql`
- Create: `wrangler.toml`
- Create: `_routes.json`

**Interfaces:**
- Produces: tables `content` and `content_versions` as specified in the spec; local D1 named `hunterboard`; binding name `DB`.

- [ ] **Step 1: Write `migrations/0001_content.sql`**

```sql
CREATE TABLE IF NOT EXISTS content (
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  data TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, slug)
);
CREATE TABLE IF NOT EXISTS content_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  slug TEXT NOT NULL,
  data TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  saved_at TEXT NOT NULL DEFAULT (datetime('now')),
  saved_by TEXT
);
CREATE INDEX IF NOT EXISTS content_kind_position ON content (kind, position);
CREATE INDEX IF NOT EXISTS versions_kind_slug ON content_versions (kind, slug, id DESC);
```

- [ ] **Step 2: Write `wrangler.toml`** (dummy id is intentional; the owner replaces it after `d1 create`)

```toml
name = "hunterboard"
compatibility_date = "2026-12-10"

[[d1_databases]]
binding = "DB"
database_name = "hunterboard"
database_id = "00000000-0000-0000-0000-000000000000"
```

- [ ] **Step 3: Write `_routes.json`**

```json
{ "version": 1, "include": ["/api/*"], "exclude": [] }
```

- [ ] **Step 4: Apply locally and confirm**

Run: `npx wrangler d1 execute hunterboard --local --file migrations/0001_content.sql`
Then: `npx wrangler d1 execute hunterboard --local --command "SELECT name FROM sqlite_master WHERE type='table'" --json`
Expected: output contains `content` and `content_versions`.

- [ ] **Step 5: Commit**

```bash
git add migrations/0001_content.sql wrangler.toml _routes.json
git commit -m "feat: add D1 schema and Pages Functions config"
```

---

### Task 2: Quest validation core (TDD)

**Files:**
- Create: `lib/quests.mjs`
- Test: `tools/quests.test.mjs`

**Interfaces:**
- Produces:
  - `QUEST_TYPES: string[]`
  - `slugify(name: string): string`
  - `uniqueSlug(base: string, taken: string[]): string`
  - `validateQuest(input: unknown): { ok: true, data: Quest } | { ok: false, errors: Record<string, string> }`

- [ ] **Step 1: Write the failing tests**

```js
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

test('unknown keys are dropped, known optional fields survive', () => {
  const result = validateQuest({ ...base(), junk: 1, note: 'keep me' });
  assert.equal(result.ok, true);
  assert.equal('junk' in result.data, false);
  assert.equal(result.data.note, 'keep me');
  assert.equal(result.data.monsters.length, 1);
});
```

- [ ] **Step 2: Run the tests**

Run: `node --test tools/quests.test.mjs`
Expected: FAIL — cannot find module `../lib/quests.mjs`.

- [ ] **Step 3: Implement `lib/quests.mjs`**

Rules to encode: `slugify` = lowercase, NFKD with combining marks removed, `×` → `x`, non `[a-z0-9]` runs → `-`, trim `-`, cap 80 chars, fallback `quest`. `validateQuest` builds a fresh object with only the known keys, trims strings, coerces numeric strings, `""`/`null`/`undefined` → `null` for `xp`/`zenny`, rejects non-finite numbers, requires `time` 1–60 and `stars` 0–10, validates `monsters` as `{ name, hp: number|null, variant: string|null, note: string|null }` and `rewards` as non-empty strings, and checks `source` parses as an `http(s)` URL or null. Return `errors` keyed by field name; never throw on bad input.

- [ ] **Step 4: Run the tests**

Run: `node --test tools/quests.test.mjs`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/quests.mjs tools/quests.test.mjs
git commit -m "feat: add quest slug and validation core"
```

---

### Task 3: Seed generator

**Files:**
- Create: `tools/seed-quests.mjs`
- Create (generated): `seed/quests.json`, `seed/quests.sql`

**Interfaces:**
- Consumes: `validateQuest`, `slugify`, `uniqueSlug`.
- Produces: `seed/quests.json` — array of validated quest records with `position` 0..n-1, in the exact order the public board shows today.

- [ ] **Step 1: Implement `tools/seed-quests.mjs`**

Read the three sources:
- `wilds/quests-data.js` → `new Function(src + '; return questCatalog')()`
- `wilds/event-quests.js` → `new Function(src + '; return eventQuests')()` (already maps to objects)
- curated rows in `wilds/script.js` → slice source from `const quests = [` up to the first `\n];` after it, then `new Function(slice + '; return quests')()`

Merge exactly like `script.js` lines 161–192 today: curated first; catalog rows appended when the name is new, mapped as `{ name, type: includes('ASSIGN') ? 'ASSIGNMENT' : includes('OPTIONAL') ? 'OPTIONAL' : type, stars: 0, hr: 0, xp: null, zenny: null, time: 50, objective: 'Hunt target monster(s)', target, monsters: target.split(' + ').map(name => ({ name, hp: null, note: 'Monster HP not recorded' })), unique, rewards: ['Standard quest rewards not recorded'], source }`; event rows appended when the name is new; then apply the existing defaults for `monsters`/`rewards`/`objective`.

Normalize `xp === 0` and `zenny === 0` to `null`, run every record through `validateQuest`, assign positions, assert all names are unique and `merged.length >= 150`, then write `seed/quests.json` (pretty JSON) and `seed/quests.sql` (`INSERT OR REPLACE INTO content (kind, slug, data, position) VALUES ('quests', '<slug>', '<json with ' doubled>', <position>);`).

- [ ] **Step 2: Run it**

Run: `node tools/seed-quests.mjs`
Expected: prints the record count (155) and writes both files.

- [ ] **Step 3: Check the output**

Run: `node -e "const q=require('./seed/quests.json'); console.log(q.length, q[0].name, q[0].xp, q.find(x=>x.type==='EVENT').name)"`
Expected: `155 Guardian Zoh Shia 225 <an event quest name>`.

- [ ] **Step 4: Load into local D1 and verify a row**

Run: `npx wrangler d1 execute hunterboard --local --file seed/quests.sql`
Then: `npx wrangler d1 execute hunterboard --local --command "SELECT COUNT(*) AS n FROM content" --json`
Expected: `n` is 155.

- [ ] **Step 5: Commit**

```bash
git add tools/seed-quests.mjs seed/quests.json seed/quests.sql
git commit -m "feat: seed quest records from existing data files"
```

---

### Task 4: Public API and board fetch

**Files:**
- Create: `functions/api/[[path]].js`
- Modify: `wilds/index.html` (remove the `event-quests.js` and `quests-data.js` script tags)
- Modify: `wilds/script.js` (data source only)

**Interfaces:**
- Produces: `GET /api/content/quests` → `{ items: [{ slug, position, data }] }`, non-deleted only, ordered by `position`; `GET /api/health` → `{ ok: true, db: true }`.

- [ ] **Step 1: Implement the public routes in `functions/api/[[path]].js`**

`export async function onRequest({ request, env, params })`; route on `params.path.join('/')` and method. Public list query: `SELECT slug, position, data FROM content WHERE kind = 'quests' AND deleted = 0 ORDER BY position ASC`. JSON-parse each `data`; a row whose JSON is corrupt must be skipped, not crash the request. Respond with `Content-Type: application/json` and `Cache-Control: no-store`. Unknown route → 404 JSON.

- [ ] **Step 2: Verify with the local server**

Run: `npx wrangler pages dev . --d1 DB=hunterboard` (background) and:
`curl.exe -s http://localhost:8788/api/content/quests | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(j.items.length,j.items[0].data.name)})"`
Expected: `155 Guardian Zoh Shia`.

- [ ] **Step 3: Change `wilds/index.html`**

Delete `<script src="event-quests.js"></script>` and `<script src="quests-data.js"></script>`; keep monster icons and `script.js`.

- [ ] **Step 4: Rewrite the data section of `wilds/script.js`**

Delete the curated array (lines 1–159 today) and the merge block (lines 161–192). Keep `let quests = [];`. Move the statements that read data and attach listeners — `selectedQuest`, `currentPage`, the `sortQuest`/type-filter/search listeners and the final `renderQuests()` — into `function initBoard() {}`. At the end call:

```js
fetch('/api/content/quests')
  .then((response) => response.ok ? response.json() : Promise.reject(response.status))
  .then(({ items }) => { quests = items.map((item) => item.data); initBoard(); })
  .catch(() => showLoadError());
```

`showLoadError()` replaces the quest list HTML with a short "Quest data couldn't be loaded" message and a retry button that calls `location.reload()`. Guard `initBoard` so an empty `quests` array does not throw (`selectedQuest = quests[0]?.name ?? null`). Keep every existing render function untouched.

- [ ] **Step 5: Verify in the browser**

Open `http://localhost:8788/wilds/` — row count, order, filters, sorting, search, pagination and expanding a quest must match the version before the change. Stop the server and reload: the error message must appear instead of a blank or crashed table.

- [ ] **Step 6: Commit**

```bash
git add functions/api/[[path]].js wilds/index.html wilds/script.js
git commit -m "feat: serve quests from D1 and load them on the board"
```

---

### Task 5: Session auth (TDD) and login endpoints

**Files:**
- Create: `lib/auth.mjs`
- Test: `tools/auth.test.mjs`
- Create: `.dev.vars` (gitignored, local only)
- Modify: `functions/api/[[path]].js`

**Interfaces:**
- Produces: `createSessionToken(user, secret, now?)`, `verifySessionToken(token, secret, now?)` → user|null, `sessionCookie(token)`, `clearCookie()`, `safeEqual(a, b)`.

- [ ] **Step 1: Write the failing tests**

```js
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
  const token = await createSessionToken('admin', secret);
  assert.equal(await verifySessionToken(token, 'other-secret'), null);
  assert.equal(await verifySessionToken(token.replace(/.$/, 'x'), secret), null);
  assert.equal(await verifySessionToken('not-a-token', secret), null);
  assert.equal(await verifySessionToken('', secret), null);
});

test('safeEqual compares without early exit', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'abcd'), false);
});
```

- [ ] **Step 2: Run the tests**

Run: `node --test tools/auth.test.mjs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `lib/auth.mjs`**

Token = `base64url(JSON.stringify({ u, exp })) + '.' + base64url(HMAC_SHA256(payload, secret))` using `crypto.subtle`; TTL 8 h; verify checks the signature with `safeEqual`, then `exp > now`, and returns `u` or `null`. `safeEqual` compares byte lengths and XOR-accumulates. `sessionCookie` sets `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=28800`; `clearCookie` sets `Max-Age=0`.

- [ ] **Step 4: Run the tests**

Run: `node --test tools/auth.test.mjs`
Expected: PASS (3 tests).

- [ ] **Step 5: Add the endpoints**

In the function add `POST /api/admin/login` (body read, 4 KB cap, `safeEqual` against `env.ADMIN_USER` / `env.ADMIN_PASSWORD`, 400 ms delay and a 5-per-10-minutes per-IP counter on failure), `POST /api/admin/logout` (clears cookie), and `GET /api/admin/session` (`{ user }` or 401). Add a `requireUser(request, env)` helper used by every `/api/admin/*` route except login/logout/session.

- [ ] **Step 6: Create `.dev.vars`**

```
ADMIN_USER=admin
ADMIN_PASSWORD=admin
SESSION_SECRET=dev-only-secret-change-in-production-0123456789
```

- [ ] **Step 7: Verify with curl against the local server**

- wrong password → 401 and no `Set-Cookie`;
- correct password → 200 with `hb_admin` cookie (`-c cookies.txt`);
- `GET /api/admin/session` with `-b cookies.txt` → 200 `{ "user": "admin" }`;
- `GET /api/admin/session` without the cookie → 401;
- `POST /api/admin/logout` → then session → 401.

- [ ] **Step 8: Commit**

```bash
git add lib/auth.mjs tools/auth.test.mjs "functions/api/[[path]].js"
git commit -m "feat: add admin session login"
```

---

### Task 6: Admin quest CRUD

**Files:**
- Modify: `lib/quests.mjs`, `tools/quests.test.mjs`
- Modify: `functions/api/[[path]].js`

**Interfaces:**
- Consumes: `validateQuest`, `uniqueSlug`, `requireUser`.
- Produces routes:
  - `GET /api/admin/quests` → `{ items: [{ slug, position, updated_at, data }] }` (non-deleted)
  - `GET /api/admin/quests/trash` → deleted items + `updated_at`
  - `POST /api/admin/quests` → 201 `{ slug }`; 409 `{ error: 'name_taken' }`
  - `PUT /api/admin/quests/:slug` → 200 `{ slug }`
  - `DELETE /api/admin/quests/:slug` → 200
  - `POST /api/admin/quests/:slug/restore` → 200
  - `GET /api/admin/quests/:slug/versions` → `{ items: [{ id, saved_at, saved_by, data }] }`, newest first, max 20
  - `POST /api/admin/quests/:slug/versions/:id/restore` → 200
  - `GET /api/admin/export` → full JSON download with `Content-Disposition`

- [ ] **Step 1: Add the failing name-uniqueness test**

```js
test('validateQuest leaves uniqueness to the caller', () => {
  const a = validateQuest(base());
  const b = validateQuest({ ...base(), name: '  hot on their tails ' });
  assert.equal(a.ok && b.ok, true);
  assert.equal(a.data.name === b.data.name, false); // trimming only, case preserved
});
```

Run `node --test tools/quests.test.mjs` — expected FAIL if `name` is not trimmed; fix in `validateQuest` so it passes.

- [ ] **Step 2: Implement the routes**

Name check across all rows of kind `quests` including deleted (`SELECT slug, data FROM content WHERE kind='quests'` then compare `data.name.trim().toLowerCase()`); exclude the row being updated. Create slug via `uniqueSlug(slugify(name), existingSlugs)`. Every update snapshots the old row into `content_versions` before writing; `updated_at = datetime('now')`. Delete sets `deleted = 1`; restore sets `deleted = 0`; version restore snapshots the current row, then writes the snapshot back. Validate before every write; respond `{ errors }` with 400 and write nothing. 404 when the slug is unknown; 405/404 for wrong methods.

- [ ] **Step 3: Verify with curl**

Create a quest with name `Test Quest`, read it back, renaming it (slug must not change), clear `xp` (must store `null`), create a second quest with the same name (409), delete it, see it in `/trash`, restore it, edit it twice and check the version list, restore the older version, and download `/export`. Wrong method and missing session must return 401/404, never touch D1.

- [ ] **Step 4: Commit**

```bash
git add lib/quests.mjs tools/quests.test.mjs "functions/api/[[path]].js"
git commit -m "feat: admin quest CRUD with versions and trash"
```

---

### Task 7: Admin UI

**Files:**
- Create: `admin/index.html`, `admin/admin.js`, `admin/admin.css`

**Interfaces:**
- Consumes every admin route above; same-origin cookies, no tokens in JS.

- [ ] **Step 1: Build the shell and login**

`admin/index.html`: `<meta name="robots" content="noindex">`, link `../shared/styles.css` + `admin.css`, root `<main id="app">`. On load call `GET /api/admin/session`; 401 shows the login form (username, password, error line), success renders the dashboard. All copy Indonesian.

- [ ] **Step 2: Dashboard**

Cards: total quest, jumlah per tipe (assignment/opsional/event), "terakhir diubah", buttons "Kelola quest", "Sampah", "Ekspor JSON". Counts come from `GET /api/admin/quests` + `/trash` (no new endpoint).

- [ ] **Step 3: Quest editor**

Search box (name), type filter, table (nama, tipe, bintang, HR, zenny, HP tercatat), sorted by position. "Tambah quest" opens the form. Row click opens the same form filled in, with Simpan, Hapus (confirm dialog), and a "Riwayat" list with "Pulihkan" buttons. Form: name, type select, stars/hr/xp/zenny/time number inputs (xp/zenny accept empty), objective, target, repeatable monsters (name, hp, variant, note), repeatable rewards (one line each), unique, note, source. Show server `errors` inline next to fields; show a status line on success/failure.

- [ ] **Step 4: Trash view**

List deleted quests with delete time and a "Pulihkan" button.

- [ ] **Step 5: Verify end-to-end locally**

With `npx wrangler pages dev . --d1 DB=hunterboard`: log in as `admin`/`admin`, create a quest, see it appear on `/wilds/` after refresh, edit and re-check, clear zenny and confirm "Zenny not published", delete and confirm it disappears from the board and appears in Sampah, restore it, restore an older version, export JSON, log out and confirm `/admin` shows the login form. Then log in with a wrong password → error, no access.

- [ ] **Step 6: Commit**

```bash
git add admin/
git commit -m "feat: add admin dashboard and quest editor"
```

---

### Task 8: Documentation and legacy cleanup

**Files:**
- Modify: `README.md`
- Modify: `wilds/quests-data.js`, `wilds/event-quests.js` (header comment only)
- Delete: `wilds/quests-data.json`

- [ ] **Step 1: Rewrite the "Editing content" quest entry**

State that quests are edited at `/admin`, that D1 is authoritative, that `node tools/build-tutorials.js` is unaffected, and that the old JS arrays are seed archives. Add an "Admin & database" section: one-time setup (D1 create, migrations, seed, dashboard binding, three secrets), local development (`npx wrangler pages dev . --d1 DB=hunterboard`, `.dev.vars`), backup (`npx wrangler d1 export hunterboard --remote --output backups/<date>.sql`, plus the admin export button), and the security note (change the default password before sharing the URL).

- [ ] **Step 2: Add the legacy headers**

`wilds/quests-data.js`: `// LEGACY SEED ARCHIVE — not loaded by the site. Wilds quests live in D1; edit at /admin.` Same for `event-quests.js`.

- [ ] **Step 3: Confirm nothing still loads them and the site is intact**

Run: `grep -rn "quests-data\|event-quests" --include=*.html --include=*.js .` — expected: only the legacy files and `tools/seed-quests.mjs`.
Run: `node tools/build-tutorials.js` — expected: no errors, tutorial pages unchanged (check `git status`).

- [ ] **Step 4: Commit**

```bash
git add README.md wilds/quests-data.js wilds/event-quests.js
git rm wilds/quests-data.json
git commit -m "docs: document admin and D1 workflow; archive legacy quest files"
```

---

## Manual steps for the owner (not code)

1. `npx wrangler login`, `npx wrangler d1 create hunterboard`, replace `database_id` in `wrangler.toml`.
2. Apply `migrations/0001_content.sql` and `seed/quests.sql` with `--remote`.
3. Pages → Settings → Bindings → D1 `DB`; Settings → Variables and Secrets → `ADMIN_USER`, `ADMIN_PASSWORD`, `SESSION_SECRET`.
4. Push so the deployment picks up Functions, `_routes.json`, bindings and secrets.
5. Log in at `/admin`, change the password secret to something not `admin`, and take one D1 export as the first backup.