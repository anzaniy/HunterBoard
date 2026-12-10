# Public Profiles — Design

**Date:** 2026-12-10
**Status:** awaiting approval

## Intent

Every account gets a public profile page it can edit: display name, bio, avatar, Hunter Rank, platform, main weapon, and social links. The account stays username + password; the username is what comments and login use, the display name is what the profile shows.

## Scope

- New migration `0004_profiles.sql` adding profile columns to `users` (all defaulted, so existing accounts work unchanged).
- `GET /api/profiles/<username>` (public) and `PUT /api/profile` (logged-in user edits their own row).
- New static page `/u/?u=<username>`: public read view, plus an inline edit form when the viewer is that user.
- Topbar username links to your own profile; comment author names link to the author's profile.
- Avatar upload: file → canvas crop/resize to 256×256 JPEG in the browser → base64 data URL stored in D1.

## Non-goals

- No username change (it is the login and comment key).
- No follow/like system, comment history on the profile, or profile search.
- No R2 or other storage; avatars live in D1.
- No avatar in the comment list or admin tables (keeps comment payloads small).
- Admins get no special "edit someone else's profile" permission.

## Data model (migration 0004)

```sql
ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN bio          TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN hunter_rank  INTEGER;
ALTER TABLE users ADD COLUMN platform     TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN main_weapon  TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN discord      TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN youtube      TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN website      TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN avatar       TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN profile_updated_at TEXT;
```

## Shared options

`shared/profile-meta.mjs` holds the platform list, the 14 weapon names, and the field limits. `lib/profiles.mjs` (validation, server) and the profile page (browser) both import it, so the allowed values cannot drift.

## Validation (server, `lib/profiles.mjs`)

| Field | Rule |
|---|---|
| display_name | string, trimmed, ≤ 40 chars, may be empty (falls back to username) |
| bio | string, trimmed, ≤ 400 chars, may be empty |
| hunter_rank | empty/null or integer 1–999 |
| platform | empty or one of the three platform names |
| main_weapon | empty or one of the 14 weapon names |
| discord | ≤ 40 chars of `[A-Za-z0-9._#-]`, may be empty |
| youtube / website | empty or an `http:`/`https:` URL ≤ 200 chars |
| avatar | empty or `data:image/(jpeg|png|webp);base64,…`, ≤ 140 000 chars |

Unknown fields are ignored. A failing field returns `400 { error: '<field>_invalid' }` (`avatar_too_large` for the size cap).

## API

`GET /api/profiles/<username>` → `{ profile: { username, display_name, bio, hunter_rank, platform, main_weapon, discord, youtube, website, avatar, is_admin } }`; 404 `profile_not_found` for unknown users. No auth.

`PUT /api/profile` → auth required (401). Validates the table above, writes all editable columns plus `profile_updated_at = datetime('now')`, returns the same `{ profile }` shape. The route raises the JSON body limit from 4 KB to 200 KB so an avatar fits; the global limit stays.

## Page `/u/?u=<username>`

- Reuses the site topbar, tokens, and the account dialog (`shared/account.js`).
- Read view: avatar (or initials block), display name + `@username`, ADMIN badge, bio, HR / platform / weapon chips, links. Missing fields are simply not rendered. Unknown user → “Profile not found.” with a link home.
- Owner view (session user matches): `EDIT PROFILE` opens a form with the same fields, a file input, and `SAVE`. The avatar is read with `FileReader`, drawn to a 256×256 canvas (cover crop), exported as JPEG (quality 0.85, retry 0.7 if over 100 KB), and previewed before saving.
- Copy is English (public site).

## Security

- All user text is inserted with `textContent`/escaped HTML — no `innerHTML` with user data.
- Avatar must match the data-URL allowlist; SVG is rejected (it can carry script).
- Links render only when they start with `http://` or `https://`.
- `PUT /api/profile` edits only the session user's own row.

## Acceptance

- Existing accounts (empty columns) render fine; display name falls back to username.
- A user can set every field plus an avatar, sees it after reload, and the public profile shows it logged out.
- Oversized avatar is rejected client-side with a clear message; a forged oversized payload is rejected by the API with 400.
- Unknown or invalid profile payloads never 500.
- `/admin` keeps working; comments still load.
- `node --test tools/quests.test.mjs tools/auth.test.mjs tools/accounts.test.mjs tools/profiles.test.mjs tools/stats.test.mjs tools/api.test.mjs` passes.