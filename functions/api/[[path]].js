import { validateQuest, slugify, uniqueSlug } from '../../lib/quests.mjs';
import { normalizeUsername, validateUsername, validatePassword } from '../../lib/accounts.mjs';
import { pageKey, commentPageAllowed, validateComment } from '../../lib/comments.mjs';
import { validateProfile } from '../../lib/profiles.mjs';
import { createSessionToken, verifySessionToken, sessionCookie, clearCookie, readCookie, safeEqual, hashPassword, verifyPassword } from '../../lib/auth.mjs';

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

// shortcut: per-isolate counter, resets on cold start and is not shared across instances — add Cloudflare rate limiting if brute force ever appears.
const attempts = new Map();
const signupAttempts = new Map();
// shortcut: per-isolate 30 s throttle; keys stay until the isolate recycles.
const commentAttempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const COMMENT_WINDOW_MS = 30 * 1000;
const SESSION_COOKIE = 'hb_session';

function overLimit(map, key, max, windowMs = WINDOW_MS, now = Date.now()) {
  const entry = map.get(key);
  return Boolean(entry && now - entry.start < windowMs && entry.count >= max);
}

function recordHit(map, key, windowMs = WINDOW_MS, now = Date.now()) {
  const entry = map.get(key);
  if (!entry || now - entry.start >= windowMs) map.set(key, { start: now, count: 1 });
  else entry.count += 1;
}

async function sessionToken(request, env) {
  return verifySessionToken(readCookie(request, SESSION_COOKIE), env.SESSION_SECRET);
}

// A token only counts while the account is enabled and its session_version is unchanged.
async function activeUser(db, token) {
  if (!db || !token) return null;
  const row = await db
    .prepare('SELECT username, is_admin, disabled, session_version FROM users WHERE username = ?')
    .bind(token.user)
    .first();
  return row && !row.disabled && row.session_version === token.version ? row : null;
}

async function currentSession(request, env) {
  return activeUser(env.DB, await sessionToken(request, env));
}

async function requireAdmin(request, env) {
  if (!env.DB || !env.SESSION_SECRET) return { error: json({ error: 'not_configured' }, 503) };
  const token = await sessionToken(request, env);
  if (!token) return { error: json({ error: 'unauthorized' }, 401) };
  const row = await activeUser(env.DB, token);
  if (!row) return { error: json({ error: 'unauthorized' }, 401) };
  if (!row.is_admin) return { error: json({ error: 'forbidden' }, 403) };
  return { name: row.username };
}

const BODY_LIMIT = 4096;
const PROFILE_BODY_LIMIT = 200000;

// Login must never authenticate when the secrets are missing: safeEqual('', '') is true.
function adminConfigured(env) {
  return Boolean(env.ADMIN_USER && env.ADMIN_PASSWORD && env.SESSION_SECRET);
}

async function hasAdmin(db) {
  return Boolean(await db.prepare('SELECT 1 AS n FROM users WHERE is_admin = 1 LIMIT 1').first());
}

function sessionHeaders(token, secure) {
  return { 'set-cookie': sessionCookie(token, secure) };
}

// Returns { body } or { error: Response } so every route answers 400/413 instead of 500.
async function readJson(request, limit = BODY_LIMIT) {
  const text = await request.text();
  if (text.length > limit) return { error: json({ error: 'payload_too_large' }, 413) };
  try {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: json({ error: 'bad_request' }, 400) };
    return { body };
  } catch {
    return { error: json({ error: 'bad_request' }, 400) };
  }
}

// shortcut: one write per board load; move to Cloudflare Web Analytics if the board ever gets heavy traffic.
async function countView(db) {
  try {
    await db
      .prepare("INSERT INTO stats (name, value) VALUES ('board_views', 1) ON CONFLICT(name) DO UPDATE SET value = value + 1")
      .run();
  } catch {
    // A missing migration must not take the board down.
  }
}

function listQuests(db) {
  return db
    .prepare("SELECT slug, position, data FROM content WHERE kind = 'quests' AND deleted = 0 ORDER BY position ASC")
    .all()
    .then(({ results }) =>
      (results || []).flatMap((row) => {
        try {
          return [{ slug: row.slug, position: row.position, data: JSON.parse(row.data) }];
        } catch (error) {
          // A corrupt row must not take the whole board down.
          return [];
        }
      }),
    );
}

function publicProfile(row) {
  return {
    username: row.username,
    is_admin: Boolean(row.is_admin),
    display_name: row.display_name || '',
    bio: row.bio || '',
    hunter_rank: row.hunter_rank ?? null,
    platform: row.platform || '',
    main_weapon: row.main_weapon || '',
    discord: row.discord || '',
    youtube: row.youtube || '',
    website: row.website || '',
    avatar: row.avatar || '',
  };
}

export async function onRequest({ request, env, params }) {
  const path = (params.path || []).join('/');
  const method = request.method;
  const db = env.DB;

  try {
    if (method === 'GET' && path === 'health') {
      await db.prepare('SELECT 1').first();
      return json({ ok: true, db: true });
    }

    if (method === 'GET' && path === 'content/quests') {
      if (!db) return json({ error: 'db_not_configured' }, 503);
      const items = await listQuests(db);
      await countView(db);
      return json({ items });
    }

    if (method === 'GET' && path === 'stats') {
      if (!db) return json({ views: 0 });
      try {
        const row = await db.prepare("SELECT value FROM stats WHERE name = 'board_views'").first();
        return json({ views: row?.value ?? 0 });
      } catch {
        return json({ views: 0 });
      }
    }

    if (path === 'auth/login' && method === 'POST') {
      if (!db || !env.SESSION_SECRET) return json({ error: 'not_configured' }, 503);
      const ip = request.headers.get('cf-connecting-ip') || 'local';
      if (overLimit(attempts, ip, MAX_ATTEMPTS)) return json({ error: 'too_many_attempts' }, 429);

      const parsed = await readJson(request);
      if (parsed.error) return parsed.error;
      const body = parsed.body;

      const fail = async () => {
        recordHit(attempts, ip);
        await new Promise((resolve) => setTimeout(resolve, 400));
        return json({ error: 'invalid_credentials' }, 401);
      };

      let user;
      let isAdmin;
      let version;
      if (!(await hasAdmin(db))) {
        if (!adminConfigured(env)) return json({ error: 'not_configured' }, 503);
        if (!safeEqual(body.username || '', env.ADMIN_USER) || !safeEqual(body.password || '', env.ADMIN_PASSWORD)) return fail();
        user = normalizeUsername(env.ADMIN_USER);
        await db
          .prepare("INSERT INTO users (username, password_hash, is_admin) VALUES (?, ?, 1) ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, is_admin = 1, disabled = 0, session_version = session_version + 1")
          .bind(user, await hashPassword(env.ADMIN_PASSWORD))
          .run();
        // A squatter may have held this name; bumping the version kills their old cookie.
        version = (await db.prepare('SELECT session_version FROM users WHERE username = ?').bind(user).first()).session_version;
        isAdmin = true;
      } else {
        user = normalizeUsername(body.username);
        const row = await db.prepare('SELECT password_hash, is_admin, disabled, session_version FROM users WHERE username = ?').bind(user).first();
        if (!row || row.disabled || !(await verifyPassword(body.password, row.password_hash))) return fail();
        isAdmin = Boolean(row.is_admin);
        version = row.session_version;
      }

      attempts.delete(ip);
      const token = await createSessionToken(user, env.SESSION_SECRET, Date.now(), version);
      return json({ user, is_admin: isAdmin }, 200, sessionHeaders(token, new URL(request.url).protocol === 'https:'));
    }

    if (path === 'auth/signup' && method === 'POST') {
      if (!db || !env.SESSION_SECRET) return json({ error: 'not_configured' }, 503);
      const ip = request.headers.get('cf-connecting-ip') || 'local';
      if (overLimit(signupAttempts, ip, MAX_ATTEMPTS)) return json({ error: 'too_many_attempts' }, 429);

      const parsed = await readJson(request);
      if (parsed.error) return parsed.error;
      const username = validateUsername(parsed.body.username);
      if (!username.ok) return json({ error: username.error }, 400);
      // Reserve the bootstrap name so nobody can squat on it before the owner's first login.
      if (!(await hasAdmin(db)) && env.ADMIN_USER && username.value === normalizeUsername(env.ADMIN_USER)) {
        return json({ error: 'username_taken' }, 409);
      }
      const password = validatePassword(parsed.body.password);
      if (!password.ok) return json({ error: password.error }, 400);

      recordHit(signupAttempts, ip);
      try {
        await db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').bind(username.value, await hashPassword(password.value)).run();
      } catch (error) {
        if (String(error?.message || '').includes('UNIQUE')) return json({ error: 'username_taken' }, 409);
        throw error;
      }

      const token = await createSessionToken(username.value, env.SESSION_SECRET);
      return json({ user: username.value, is_admin: false }, 201, sessionHeaders(token, new URL(request.url).protocol === 'https:'));
    }

    if (path === 'auth/logout' && method === 'POST') {
      return json({ ok: true }, 200, { 'set-cookie': clearCookie(new URL(request.url).protocol === 'https:') });
    }

    if (path === 'auth/session' && method === 'GET') {
      if (!db || !env.SESSION_SECRET) return json({ error: 'not_configured' }, 503);
      const row = await currentSession(request, env);
      return row ? json({ user: row.username, is_admin: Boolean(row.is_admin) }) : json({ error: 'unauthorized' }, 401);
    }

    if (method === 'GET' && path === 'comments') {
      const page = new URL(request.url).searchParams.get('page');
      if (!page || !commentPageAllowed(page)) return json({ error: 'invalid_page' }, 400);
      if (!db) return json({ items: [] });
      const { results } = await db
        .prepare(`SELECT c.id, c.username, c.body, c.created_at, COALESCE(u.is_admin, 0) AS is_admin
          FROM comments c LEFT JOIN users u ON u.username = c.username
          WHERE c.page = ? AND c.deleted = 0 ORDER BY c.id DESC LIMIT 100`)
        .bind(pageKey(page))
        .all();
      return json({ items: results || [] });
    }

    if (method === 'POST' && path === 'comments') {
      if (!db) return json({ error: 'not_configured' }, 503);
      const row = await currentSession(request, env);
      if (!row) return json({ error: 'unauthorized' }, 401);

      const parsed = await readJson(request);
      if (parsed.error) return parsed.error;
      const body = parsed.body;
      if (!commentPageAllowed(body.page)) return json({ error: 'invalid_page' }, 400);
      const comment = validateComment(body.body);
      if (!comment.ok) return json({ error: comment.error }, 400);

      if (overLimit(commentAttempts, row.username, 1, COMMENT_WINDOW_MS)) return json({ error: 'too_fast' }, 429);
      recordHit(commentAttempts, row.username, COMMENT_WINDOW_MS);

      await db
        .prepare('INSERT INTO comments (page, username, body) VALUES (?, ?, ?)')
        .bind(pageKey(body.page), row.username, comment.value)
        .run();
      return json({ ok: true }, 201);
    }

    if (method === 'GET' && path.startsWith('profiles/')) {
      if (!db) return json({ error: 'not_configured' }, 503);
      const username = normalizeUsername(path.slice('profiles/'.length));
      const row = await db
        .prepare('SELECT username, is_admin, display_name, bio, hunter_rank, platform, main_weapon, discord, youtube, website, avatar FROM users WHERE username = ?')
        .bind(username)
        .first();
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
      const profile = valid.value;
      await db
        .prepare(`UPDATE users SET display_name = ?, bio = ?, hunter_rank = ?, platform = ?, main_weapon = ?,
            discord = ?, youtube = ?, website = ?, avatar = ?, profile_updated_at = datetime('now') WHERE username = ?`)
        .bind(profile.display_name, profile.bio, profile.hunter_rank, profile.platform, profile.main_weapon,
          profile.discord, profile.youtube, profile.website, profile.avatar, row.username)
        .run();
      const updated = await db
        .prepare('SELECT username, is_admin, display_name, bio, hunter_rank, platform, main_weapon, discord, youtube, website, avatar FROM users WHERE username = ?')
        .bind(row.username)
        .first();
      return json({ profile: publicProfile(updated) });
    }

    if (path.startsWith('admin/')) {
      const auth = await requireAdmin(request, env);
      if (auth.error) return auth.error;

      if (path === 'admin/users' && method === 'GET') {
        const { results } = await db
          .prepare('SELECT username, is_admin, disabled, created_at FROM users ORDER BY username ASC')
          .all();
        return json({ items: results || [] });
      }

      if (path === 'admin/users' && method === 'POST') {
        const parsed = await readJson(request);
        if (parsed.error) return parsed.error;
        const username = validateUsername(parsed.body.username);
        if (!username.ok) return json({ error: username.error }, 400);
        const password = validatePassword(parsed.body.password);
        if (!password.ok) return json({ error: password.error }, 400);
        try {
          await db
            .prepare('INSERT INTO users (username, password_hash, is_admin) VALUES (?, ?, ?)')
            .bind(username.value, await hashPassword(password.value), parsed.body.is_admin ? 1 : 0)
            .run();
        } catch (error) {
          if (String(error?.message || '').includes('UNIQUE')) return json({ error: 'username_taken' }, 409);
          throw error;
        }
        return json({ ok: true }, 201);
      }

      const account = path.match(/^admin\/users\/([^/]+)$/);
      if (account && method === 'PUT') {
        const parsed = await readJson(request);
        if (parsed.error) return parsed.error;
        const body = parsed.body;
        const row = await db.prepare('SELECT username, is_admin, disabled FROM users WHERE username = ?').bind(account[1]).first();
        if (!row) return json({ error: 'not_found' }, 404);

        const sets = [];
        const values = [];
        let bump = false;
        if (body.password !== undefined) {
          const password = validatePassword(body.password);
          if (!password.ok) return json({ error: password.error }, 400);
          sets.push('password_hash = ?');
          values.push(await hashPassword(password.value));
          bump = true;
        }
        const promote = body.is_admin === true;
        const demote = body.is_admin === false;
        const disable = body.disabled === true;
        const enable = body.disabled === false;
        if (promote) sets.push('is_admin = 1');
        if (demote) sets.push('is_admin = 0');
        if (disable) { sets.push('disabled = 1'); bump = true; }
        if (enable) sets.push('disabled = 0');
        if (bump) sets.push('session_version = session_version + 1');
        if (!sets.length) return json({ error: 'bad_request' }, 400);

        // Atomic: the UPDATE itself fails when no other enabled admin remains.
        const lastAdminGuard = row.is_admin && !row.disabled && (demote || disable);
        const sql = lastAdminGuard
          ? `UPDATE users SET ${sets.join(', ')} WHERE username = ? AND EXISTS (SELECT 1 FROM users WHERE is_admin = 1 AND disabled = 0 AND username <> ?)`
          : `UPDATE users SET ${sets.join(', ')} WHERE username = ?`;
        const updated = await db
          .prepare(sql)
          .bind(...values, row.username, ...(lastAdminGuard ? [row.username] : []))
          .run();
        if (lastAdminGuard && !updated.meta?.changes) return json({ error: 'last_admin' }, 409);
        return json({ ok: true });
      }

      if (path === 'admin/comments' && method === 'GET') {
        const page = new URL(request.url).searchParams.get('page');
        const sql = page
          ? 'SELECT id, page, username, body, created_at FROM comments WHERE deleted = 0 AND page = ? ORDER BY id DESC LIMIT 100'
          : 'SELECT id, page, username, body, created_at FROM comments WHERE deleted = 0 ORDER BY id DESC LIMIT 100';
        const statement = db.prepare(sql);
        const { results } = await (page ? statement.bind(pageKey(page)) : statement).all();
        return json({ items: results || [] });
      }

      const commentId = path.match(/^admin\/comments\/(\d+)$/);
      if (commentId && method === 'DELETE') {
        const updated = await db.prepare('UPDATE comments SET deleted = 1 WHERE id = ? AND deleted = 0').bind(Number(commentId[1])).run();
        if (!updated.meta?.changes) return json({ error: 'not_found' }, 404);
        return json({ ok: true });
      }

      if (path === 'admin/quests' && method === 'GET') {
        const { results } = await db
          .prepare("SELECT slug, position, updated_at, data FROM content WHERE kind = 'quests' AND deleted = 0 ORDER BY position ASC")
          .all();
        const items = (results || []).flatMap((row) => {
          try {
            return [{ slug: row.slug, position: row.position, updated_at: row.updated_at, data: JSON.parse(row.data) }];
          } catch {
            return [];
          }
        });
        return json({ items });
      }

      if (path === 'admin/export' && method === 'GET') {
        const items = await listQuests(db);
        return new Response(JSON.stringify(items, null, 2), {
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'content-disposition': `attachment; filename="hunterboard-quests-${new Date().toISOString().slice(0, 10)}.json"`,
            'cache-control': 'no-store',
          },
        });
      }

      if (path === 'admin/quests' && method === 'POST') {
        const parsed = await readJson(request);
        if (parsed.error) return parsed.error;
        const result = validateQuest(parsed.body);
        if (!result.ok) return json({ errors: result.errors }, 400);

        const { results } = await db.prepare("SELECT slug, data FROM content WHERE kind = 'quests'").all();
        const rows = (results || []).map((row) => ({ slug: row.slug, data: JSON.parse(row.data) }));
        const wanted = result.data.name.toLowerCase();
        if (rows.some((row) => row.data.name.toLowerCase() === wanted)) return json({ error: 'name_taken' }, 409);

        const slug = uniqueSlug(slugify(result.data.name), rows.map((row) => row.slug));
        const next = await db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS n FROM content WHERE kind = 'quests'").first();
        await db
          .prepare("INSERT INTO content (kind, slug, data, position, updated_at) VALUES ('quests', ?, ?, ?, datetime('now'))")
          .bind(slug, JSON.stringify(result.data), next?.n ?? 0)
          .run();
        return json({ slug }, 201);
      }

      if (path === 'admin/quests/trash' && method === 'GET') {
        const { results } = await db
          .prepare("SELECT slug, position, updated_at, data FROM content WHERE kind = 'quests' AND deleted = 1 ORDER BY updated_at DESC")
          .all();
        return json({ items: (results || []).map((row) => ({ slug: row.slug, position: row.position, updated_at: row.updated_at, data: JSON.parse(row.data) })) });
      }

      const versionRestore = path.match(/^admin\/quests\/([^/]+)\/versions\/(\d+)\/restore$/);
      if (versionRestore && method === 'POST') {
        const [, slug, id] = versionRestore;
        const version = await db.prepare("SELECT data FROM content_versions WHERE id = ? AND kind = 'quests' AND slug = ?").bind(Number(id), slug).first();
        if (!version) return json({ error: 'not_found' }, 404);
        const current = await db.prepare("SELECT data FROM content WHERE kind = 'quests' AND slug = ?").bind(slug).first();
        if (!current) return json({ error: 'not_found' }, 404);

        await db
          .prepare("INSERT INTO content_versions (kind, slug, data, saved_by) VALUES ('quests', ?, ?, ?)")
          .bind(slug, current.data, auth.name)
          .run();
        await db.prepare("UPDATE content SET data = ?, updated_at = datetime('now') WHERE kind = 'quests' AND slug = ?").bind(version.data, slug).run();
        return json({ ok: true });
      }

      const versionsOf = path.match(/^admin\/quests\/([^/]+)\/versions$/);
      if (versionsOf && method === 'GET') {
        const { results } = await db
          .prepare("SELECT id, data, saved_at, saved_by FROM content_versions WHERE kind = 'quests' AND slug = ? ORDER BY id DESC LIMIT 20")
          .bind(versionsOf[1])
          .all();
        return json({ items: (results || []).map((row) => ({ id: row.id, saved_at: row.saved_at, saved_by: row.saved_by, data: JSON.parse(row.data) })) });
      }

      const restore = path.match(/^admin\/quests\/([^/]+)\/restore$/);
      if (restore && method === 'POST') {
        const updated = await db
          .prepare("UPDATE content SET deleted = 0, updated_at = datetime('now') WHERE kind = 'quests' AND slug = ?")
          .bind(restore[1])
          .run();
        if (!updated.meta?.changes) return json({ error: 'not_found' }, 404);
        return json({ ok: true });
      }

      const item = path.match(/^admin\/quests\/([^/]+)$/);
      if (item && method === 'PUT') {
        const slug = item[1];
        const parsed = await readJson(request);
        if (parsed.error) return parsed.error;
        const result = validateQuest(parsed.body);
        if (!result.ok) return json({ errors: result.errors }, 400);

        const existing = await db.prepare("SELECT data FROM content WHERE kind = 'quests' AND slug = ?").bind(slug).first();
        if (!existing) return json({ error: 'not_found' }, 404);

        const { results } = await db.prepare("SELECT slug, data FROM content WHERE kind = 'quests'").all();
        const wanted = result.data.name.toLowerCase();
        const taken = (results || []).some((row) => row.slug !== slug && JSON.parse(row.data).name.toLowerCase() === wanted);
        if (taken) return json({ error: 'name_taken' }, 409);

        await db
          .prepare("INSERT INTO content_versions (kind, slug, data, saved_by) VALUES ('quests', ?, ?, ?)")
          .bind(slug, existing.data, auth.name)
          .run();
        await db.prepare("UPDATE content SET data = ?, updated_at = datetime('now') WHERE kind = 'quests' AND slug = ?").bind(JSON.stringify(result.data), slug).run();
        return json({ slug });
      }

      if (item && method === 'DELETE') {
        const updated = await db
          .prepare("UPDATE content SET deleted = 1, updated_at = datetime('now') WHERE kind = 'quests' AND slug = ?")
          .bind(item[1])
          .run();
        if (!updated.meta?.changes) return json({ error: 'not_found' }, 404);
        return json({ ok: true });
      }
    }

    return json({ error: 'not_found' }, 404);
  } catch (error) {
    console.error('api error', path, error);
    return json({ error: 'internal' }, 500);
  }
}