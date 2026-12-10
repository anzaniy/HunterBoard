import { validateQuest, slugify, uniqueSlug } from '../../lib/quests.mjs';
import { createSessionToken, verifySessionToken, sessionCookie, clearCookie, readCookie, safeEqual } from '../../lib/auth.mjs';

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

// shortcut: per-isolate counter, resets on cold start and is not shared across instances — add Cloudflare rate limiting if brute force ever appears.
const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

function tooManyAttempts(ip, now = Date.now()) {
  const entry = attempts.get(ip);
  return Boolean(entry && now - entry.start < WINDOW_MS && entry.count >= MAX_ATTEMPTS);
}

function recordFailure(ip, now = Date.now()) {
  const entry = attempts.get(ip);
  if (!entry || now - entry.start >= WINDOW_MS) attempts.set(ip, { start: now, count: 1 });
  else entry.count += 1;
}

async function currentUser(request, env) {
  return verifySessionToken(readCookie(request, 'hb_admin'), env.SESSION_SECRET);
}

async function requireUser(request, env) {
  const user = await currentUser(request, env);
  return user ? null : json({ error: 'unauthorized' }, 401);
}

const BODY_LIMIT = 4096;

// Login must never authenticate when the secrets are missing: safeEqual('', '') is true.
function adminConfigured(env) {
  return Boolean(env.ADMIN_USER && env.ADMIN_PASSWORD && env.SESSION_SECRET);
}

// Returns { body } or { error: Response } so every route answers 400/413 instead of 500.
async function readJson(request) {
  const text = await request.text();
  if (text.length > BODY_LIMIT) return { error: json({ error: 'payload_too_large' }, 413) };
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

    if (path === 'admin/login' && method === 'POST') {
      const ip = request.headers.get('cf-connecting-ip') || 'local';
      if (tooManyAttempts(ip)) return json({ error: 'too_many_attempts' }, 429);
      if (!adminConfigured(env)) {
        console.error('admin login refused: ADMIN_USER, ADMIN_PASSWORD and SESSION_SECRET must all be set');
        return json({ error: 'not_configured' }, 500);
      }

      const parsed = await readJson(request);
      if (parsed.error) return parsed.error;
      const body = parsed.body;

      const userOk = safeEqual(body.username || '', env.ADMIN_USER);
      const passOk = safeEqual(body.password || '', env.ADMIN_PASSWORD);
      if (!userOk || !passOk) {
        recordFailure(ip);
        await new Promise((resolve) => setTimeout(resolve, 400));
        return json({ error: 'invalid_credentials' }, 401);
      }

      attempts.delete(ip);
      const token = await createSessionToken(body.username, env.SESSION_SECRET);
      const secure = new URL(request.url).protocol === 'https:';
      return json({ user: body.username }, 200, { 'set-cookie': sessionCookie(token, secure) });
    }

    if (path === 'admin/logout' && method === 'POST') {
      return json({ ok: true }, 200, { 'set-cookie': clearCookie(new URL(request.url).protocol === 'https:') });
    }

    if (path === 'admin/session' && method === 'GET') {
      const user = await currentUser(request, env);
      return user ? json({ user }) : json({ error: 'unauthorized' }, 401);
    }

    if (path.startsWith('admin/')) {
      const denied = await requireUser(request, env);
      if (denied) return denied;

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
          .bind(slug, current.data, await currentUser(request, env))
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
          .bind(slug, existing.data, await currentUser(request, env))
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