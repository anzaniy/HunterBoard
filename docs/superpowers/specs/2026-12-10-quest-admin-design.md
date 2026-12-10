# Wilds Quest Admin — Design

Date: 2026-12-10
Status: awaiting approval

## Intent

The site is content-driven, but content lives in hand-edited JS arrays. Adding or fixing a quest means editing `wilds/script.js`, `wilds/quests-data.js` and/or `wilds/event-quests.js` by hand, then committing. The goal is a small admin area at `/admin` where the owner can log in, see the state of the site, and add/edit/delete Wilds quests with a form, with changes live immediately.

Wilds quests are the first (and, in this version, only) managed collection. Monsters, builds and tutorials come later; the storage shape must not need a rewrite when they do.

## Goals

- `/admin` dashboard with quest counts and last update, plus entry point to the quest editor.
- Quest editor: searchable table, add, edit, delete, with server-side validation.
- Changes are live immediately after save, no git commit and no deploy.
- Recover from mistakes: previous version of every record kept and restorable from the dashboard, plus a one-click JSON export.
- Public Wilds quest board keeps working with no visible change other than its data source.

## Non-goals

- Managing builds, monsters or tutorials in this version. The storage allows it; no UI is built now.
- Multiple users, roles, audit log, or per-field permissions. One admin account.
- Image upload. Icons stay files in the repo.
- Changing the static tutorial pages (`node tools/build-tutorials.js` still owns them).
- Public-site redesign.

## Anti-goals

- Credentials committed to the repo. Anything that ships in a static file is public.
- Data that exists in two writable places. After migration, D1 is the single writable source; the old JS files become read-only seed material.
- A CMS dependency, framework or build step for the public site.

## Constraints

- Pure static site on Cloudflare Pages, no framework, no npm dependencies for the site itself. Deploy = `git push origin main`.
- Cloudflare Pages Functions are available (they need no build step) and can bind a D1 database.
- Free-tier limits are far above this site's traffic.
- Public quest page is already rendered client-side, so moving its data behind `fetch` costs no SEO.

## Decisions (owner-approved)

1. **Storage: Cloudflare D1, not git-as-database.** Approved because more content is coming. Consequence: content edits no longer produce git history; `content_versions` + JSON export replace it.
2. **One generic `content` table, not a table per collection.** Records are JSON documents keyed by `kind`; a new collection needs no migration.
3. **Login: own username/password form, not Cloudflare Access.** The owner asked for username/password. Credentials and session signing secret live in Cloudflare secrets / local `.dev.vars`, never in the repo. Initial value is `admin` / `admin`, changeable without a deploy.
4. **Phase 1 scope: Wilds quests only**, done end-to-end and live before anything else.

## Approaches considered

- **Git as the database (admin commits files via GitHub API).** Keeps history and static hosting, no DB. Rejected by the owner because of planned volume; also couples every edit to a 10–30 s deploy.
- **Hosted git CMS (Pages CMS / Decap).** Least custom code, but only understands JSON/Markdown, requires converting the data format, and gives a generic form instead of a quest table. Rejected.
- **D1 with a table per collection.** Typed and queryable, but builds are nested and each new collection needs schema + migration. Rejected in favour of the generic `content` table.
- **Cloudflare Access (email OTP).** Strongest and least code, but not the username/password the owner asked for. Not used now; can be layered on `/admin` later without changes to the app.

## Data model

### `content`

```sql
CREATE TABLE content (
  kind       TEXT    NOT NULL,           -- 'quests'
  slug       TEXT    NOT NULL,           -- stable id, derived from name once
  data       TEXT    NOT NULL,           -- full record as JSON
  position   INTEGER NOT NULL DEFAULT 0, -- display order
  deleted    INTEGER NOT NULL DEFAULT 0, -- 1 = in trash, hidden from the public board
  created_at TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT    NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, slug)
);
```

### `content_versions`

```sql
CREATE TABLE content_versions (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  kind     TEXT NOT NULL,
  slug     TEXT NOT NULL,
  data     TEXT NOT NULL,               -- snapshot before the change
  deleted  INTEGER NOT NULL DEFAULT 0,  -- 1 when the snapshot is a deletion
  saved_at TEXT NOT NULL DEFAULT (datetime('now')),
  saved_by TEXT
);
```

Every update snapshots the previous `data`. Deletes do not need a version row: the record stays in `content` with `deleted = 1`, so the trash restore is just a flag flip. Versions are kept indefinitely (records are small). Restore writes the snapshot back as the current record.

### Quest record shape

This is the shape the current page actually renders after its merge logic, not the reduced shape of `quests-data.js`:

```js
{
  name: "Hot on Their Tails",      // required, unique-ish, used for slug
  type: "ASSIGNMENT",              // ASSIGNMENT | OPTIONAL | EVENT
  stars: 3,                        // 0–10
  hr: 5,                           // 0–100
  xp: 225,                         // nullable — null = not published
  zenny: 10080,                    // nullable — null = not published
  time: 18,                        // minutes, nullable
  objective: "Hunt the Quematrice",
  target: "Quematrice",            // optional, display shorthand
  monsters: [{ name: "Quematrice", hp: null, variant: null, note: null }],
  unique: "Quematrice materials",
  rewards: ["Quematrice materials", "..."],
  note: null,                      // free-text footnote, rendered as-is when set
  source: "https://mhwilds.kiranico.com/..."
}
```

`null` means "not published" and the renderer already has copy for that; the admin form must allow clearing a number back to null rather than forcing `0`. `time` is the exception: it is required (the renderer prints it unguarded and sorts on it). `note` is preserved and editable — two records use it today. `slug` is generated from `name` on create and never changes afterwards, so a rename does not break links or version history. `name` must be unique (case-insensitive); the board uses the name as its row key, so duplicates would make selection ambiguous. Slug collisions from different names get `-2`, `-3` suffixes automatically.

Seeding normalizes `0` → `null` for `xp`/`zenny` only: the current page treats both as "not published", so the rendered output is unchanged, while the admin form shows an empty number box instead of a fake zero. `stars`/`hr` stay `0` for catalog-only rows because the board currently shows `0★ · HR 0+`; fixing those values is content work for the owner in the admin, not something the seed invents.

### Seed migration

`tools/seed-quests.js` reproduces the current merge exactly — curated rows in `wilds/script.js` first, then `questCatalog` rows not already present, then `eventQuests` rows not already present, with the same normalization — and writes `seed/quests.json` plus `seed/quests.sql` (properly escaped, `INSERT OR REPLACE`). The SQL file is applied once with `wrangler d1 execute --remote`; both files stay in the repo as the migration record and offline backup. After seeding, the three source arrays are removed/frozen as described below.

Row order: seed `position` from the merged order so the board looks identical on day one.

## API

One catch-all Pages Function (no dependencies): `functions/api/[[path]].js`, importing pure helpers from `lib/*.mjs`. A `_routes.json` with `include: ["/api/*"]` keeps every static request off the Functions quota (otherwise every page hit invokes a Function).

Public:

- `GET /api/content/quests` → `{ items: [{ slug, position, data }] }`. No auth, no cache header (content changes rarely but must appear immediately; D1 reads are cheap at this traffic).
- `GET /api/health` → `{ ok: true }` (debugging binding problems).

Admin (session required):

- `POST /api/admin/login` `{ username, password }` → sets `hb_admin` cookie.
- `POST /api/admin/logout`
- `GET /api/admin/session` → `{ user }` or 401.
- `GET /api/admin/quests` → includes `updated_at` per item (dashboard).
- `POST /api/admin/quests` `{ data }` → create; 409 if the name already exists; slug gets a numeric suffix if the slug itself collides.
- `PUT /api/admin/quests/:slug` `{ data }` → update (validate, snapshot, write).
- `DELETE /api/admin/quests/:slug` → soft delete: set `content.deleted = 1`; the record and its versions stay.
- `GET /api/admin/quests/trash` → deleted records, newest first.
- `POST /api/admin/quests/:slug/restore` → clears `deleted`; no version row needed.
- `POST /api/admin/quests/:slug/versions/:id/restore` → snapshots current, writes version back.
- `GET /api/admin/export` → `application/json` download of every quest record.

Validation lives once, server-side: required `name`, `type` in the allowed set, `time` a number, `stars`/`hr` numeric if present, `monsters`/`rewards` arrays of the right shape, URL check for `source`; `xp`/`zenny` may be null. The client uses HTML constraints for fast feedback and shows field errors returned as `{ errors: { field: message } }`.

## Auth

- `POST /api/admin/login` compares against `ADMIN_USER` / `ADMIN_PASSWORD` read from the environment (Cloudflare secret in production, `.dev.vars` locally). Default local values are `admin` / `admin`; the production value is set in the Cloudflare dashboard and can be changed without touching code.
- Session: `hb_admin` cookie, `HttpOnly; Secure; SameSite=Lax; Path=/`, 8-hour expiry, value = `base64(user|expiry|HMAC-SHA256(payload, SESSION_SECRET))`. Every admin call verifies signature and expiry with Web Crypto.
- Logout clears the cookie.
- Failed logins are delayed by ~1 s and counted in an in-memory per-IP map, capped at 5 per 10 minutes. `shortcut: per-isolate counter, resets on cold start and is not shared across instances — add Cloudflare rate limiting if brute force ever appears.` Access in front of `/admin` remains the upgrade path.
- The static `/admin` shell is publicly readable by design: it contains no data and all data endpoints require the session. `/admin` pages carry `noindex` and are not linked from the public site.

## Admin UI

Static, no build step, reuses `shared/styles.css` tokens.

- `admin/index.html`, `admin/admin.js`, small `admin/admin.css` additions.
- If there is no valid session: login form (username, password, error line). Otherwise: dashboard.
- Dashboard: total quests, breakdown by type (assignment / optional / event), last updated timestamp, Export button, "Kelola quest" button. Later collections appear as disabled "coming soon" cards — no dead links.
- Quest editor: search box, type filter, table (name, type, stars, HR, zenny, HP status), sort by position. Row click opens an edit panel with the form, save, delete (confirm), and "Riwayat" list with restore buttons.
- "Terhapus" (trash) view: deleted quests with their delete time and a restore button. Delete is always soft; nothing is hard-deleted from the UI.
- Form: plain labels + inputs; `xp`/`zenny` accept empty for "not published"; monsters and rewards are small repeatable rows (add/remove), `note` is a last optional text field. No rich text, no drag-and-drop ordering in phase 1 (ordering is `position`; up/down buttons only if trivial).
- All mutations show a short inline status ("tersimpan", error messages); no optimistic UI.

## Public page changes

- `wilds/index.html`: remove `event-quests.js` and `quests-data.js` script tags; keep `monster-icons.js`.
- `wilds/script.js`: delete the curated `quests` array and the merge block (lines ~1–192 today); on load, `fetch('/api/content/quests')`, map to the same `quests` array, then run the existing render/init code. On failure show "Quest data couldn't be loaded" with a retry button instead of an empty table. Guard against an empty result (`quests[0]` is referenced today).
- No other public page changes.

## Legacy files

- `wilds/quests-data.js` and `wilds/event-quests.js`: keep in place, unreferenced, with a header comment saying they are the seed archive and the admin/D1 is now authoritative. Cost of deleting: losing the readable diff source. Cost of keeping: mild confusion, mitigated by the comment and README.
- `wilds/quests-data.json`: delete; it is an unused duplicate and would be the most confusing stale copy.
- README: document the admin, D1, secrets, migrations, export/backup, and that quest content is no longer edited in git.

## One-time setup (owner, in Cloudflare dashboard / CLI)

1. `npx wrangler d1 create hunterboard` → put the `database_id` into `wrangler.toml`. That file is deliberately **local-only**: it has no `pages_build_output_dir`, so the dashboard stays the source of truth for the git deployment (per Cloudflare docs).
2. `npx wrangler d1 execute hunterboard --remote --file migrations/0001_content.sql`
3. `npx wrangler d1 execute hunterboard --remote --file seed/quests.sql`
4. Pages project → Settings → Bindings → D1 `DB` → `hunterboard` (production and preview).
5. Pages project → Settings → Variables and Secrets → `ADMIN_USER=admin`, `ADMIN_PASSWORD=<new password>`, `SESSION_SECRET=<random 32+ chars>`.
6. Deploy (any push) so Functions, `_routes.json`, the binding and the secrets reach the current deployment.

Local: `.dev.vars` with the same three values (defaults `admin` / `admin`), `npx wrangler d1 execute hunterboard --local --file ...`, `npx wrangler pages dev . --d1 DB=hunterboard`.

## Verification

- Seed row count equals today's rendered quest count (base + event, deduplicated as today).
- Public board: same rows, order, filters, sort, search, pagination as before; a failed `/api/content/quests` shows the error state, not a crash.
- Login: wrong password rejected; correct password sets cookie; logout clears it; expiry enforced; admin endpoints 401 without cookie.
- CRUD: create/edit/delete round-trips through reload; slug stays stable on rename; a cleared `xp`/`zenny` renders as "not published"; `time` cannot be cleared.
- Duplicate name rejected with 409; the two `note` records keep their note through an edit.
- Deleted quest disappears from the public board and from the main list, appears in the trash, and restores to its previous content.
- Version restore returns the previous record exactly.
- `PUT`/`DELETE` on an unknown slug returns 404; invalid payload returns field errors and writes nothing.
- No credentials or token appear in any served file.

## Left to the builder

- Exact wording/labels (Indonesian UI copy is acceptable and probably preferred by the owner).
- Whether the edit panel is a drawer or an inline page; keep it keyboard-usable.
- Whether position up/down buttons make it into phase 1.
- The precise SQL-escaping helper for the seed.
- Adding a small Node-only test or assert-based self-check for slug + validation + version logic.

## Calls made during the design review

- Deletion is soft (row kept, `deleted = 1`) with a trash view, rather than irreversible.
- `name` is unique; `slug` is the stable key but the board keys on name, so duplicates are invalid, not auto-disambiguated.
- Preserve and expose `note`; `time` is required so the existing renderer cannot print `null min`.
- Seed freezes today's values (no invented stars/HR/zenny for catalog-only rows) and converts `0` to `null` for `xp`/`zenny`, which renders identically.