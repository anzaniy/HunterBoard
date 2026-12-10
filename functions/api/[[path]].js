const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function listQuests(db) {
  const { results } = await db
    .prepare("SELECT slug, position, data FROM content WHERE kind = 'quests' AND deleted = 0 ORDER BY position ASC")
    .all();
  return (results || []).flatMap((row) => {
    try {
      return [{ slug: row.slug, position: row.position, data: JSON.parse(row.data) }];
    } catch (error) {
      // A corrupt row must not take the whole board down.
      return [];
    }
  });
}

export async function onRequest({ request, env, params }) {
  const path = (params.path || []).join('/');
  const method = request.method;

  try {
    if (method === 'GET' && path === 'health') {
      await env.DB.prepare('SELECT 1').first();
      return json({ ok: true, db: true });
    }

    if (method === 'GET' && path === 'content/quests') {
      if (!env.DB) return json({ error: 'db_not_configured' }, 503);
      return json({ items: await listQuests(env.DB) });
    }

    return json({ error: 'not_found' }, 404);
  } catch (error) {
    console.error('api error', path, error);
    return json({ error: 'internal' }, 500);
  }
}