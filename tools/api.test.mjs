// Integration test for the Pages Function using node:sqlite as the D1 stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[path]].js';
import { createSessionToken, hashPassword } from '../lib/auth.mjs';

const migration = readFileSync(new URL('../migrations/0001_content.sql', import.meta.url), 'utf8');
const statsMigration = readFileSync(new URL('../migrations/0002_stats.sql', import.meta.url), 'utf8');
const accountsMigration = readFileSync(new URL('../migrations/0003_accounts_comments.sql', import.meta.url), 'utf8');
const profilesMigration = readFileSync(new URL('../migrations/0004_profiles.sql', import.meta.url), 'utf8');
const secret = 'test-secret';

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(migration);
  sqlite.exec(statsMigration);
  sqlite.exec(accountsMigration);
  sqlite.exec(profilesMigration);

  const prepare = (sql) => {
    const statement = sqlite.prepare(sql);
    return {
      args: [],
      bind(...args) { this.args = args; return this; },
      async all() { return { results: statement.all(...this.args) }; },
      async first() { return statement.get(...this.args) ?? null; },
      async run() { const info = statement.run(...this.args); return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } }; },
    };
  };
  return { prepare, exec: (sql) => sqlite.exec(sql) };
}

const env = () => ({ DB: makeDb(), ADMIN_USER: 'admin', ADMIN_PASSWORD: 'admin', SESSION_SECRET: secret });

const call = async (e, method, path, { body, raw, cookie, ip } = {}) => {
  const url = new URL(`http://localhost/api/${path}`);
  const route = url.pathname.replace(/^\/api\//, '');
  const headers = { 'content-type': 'application/json', cookie: cookie || '' };
  if (ip) headers['cf-connecting-ip'] = ip;
  const request = new Request(url, {
    method,
    headers,
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await onRequest({ request, env: e, params: { path: route.split('/') } });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON download */ }
  return { status: response.status, json, text, headers: response.headers };
};

const login = async (e, username = 'admin', password = 'admin', ip) => {
  const response = await call(e, 'POST', 'auth/login', { body: { username, password }, ip });
  return response.headers.get('set-cookie')?.split(';')[0] ?? null;
};

const signup = async (e, username, password, ip) => {
  const response = await call(e, 'POST', 'auth/signup', { body: { username, password }, ip });
  return { status: response.status, json: response.json, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? null };
};

const quest = (overrides = {}) => ({
  name: 'Test Quest', type: 'EVENT', stars: 3, hr: 10, xp: 100, zenny: 1000, time: 20,
  objective: 'Hunt it', target: 'Quematrice', monsters: [{ name: 'Quematrice', hp: null }],
  unique: 'Materials', rewards: ['Materials'], source: null, ...overrides,
});

test('login rejects bad credentials and accepts the .dev.vars pair', async () => {
  const e = env();
  assert.equal((await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'nope' } })).status, 401);
  const ok = await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'admin' } });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie').split(';')[0];

  assert.equal((await call(e, 'GET', 'auth/session', { cookie })).json.user, 'admin');
  assert.equal((await call(e, 'GET', 'auth/session')).status, 401);
  assert.equal((await call(e, 'GET', 'admin/quests')).status, 401);
});

test('create validates, rejects duplicate names, and returns a slug', async () => {
  const e = env();
  const cookie = await login(e);
  const headers = { cookie };

  const bad = await call(e, 'POST', 'admin/quests', { body: quest({ time: '', xp: 'abc' }), ...headers });
  assert.equal(bad.status, 400);
  assert.ok(bad.json.errors.time && bad.json.errors.xp);

  const created = await call(e, 'POST', 'admin/quests', { body: quest(), ...headers });
  assert.equal(created.status, 201);
  assert.equal(created.json.slug, 'test-quest');
  assert.equal((await call(e, 'POST', 'admin/quests', { body: quest({ name: '  TEST QUEST ' }), ...headers })).status, 409);
});

test('update keeps the slug, clears numbers to null, and snapshots the old row', async () => {
  const e = env();
  const cookie = await login(e);
  const headers = { cookie };
  await call(e, 'POST', 'admin/quests', { body: quest(), ...headers });

  const update = await call(e, 'PUT', 'admin/quests/test-quest', { body: quest({ name: 'Renamed Quest', xp: '', zenny: '' }), ...headers });
  assert.equal(update.status, 200);
  assert.equal(update.json.slug, 'test-quest');

  const list = await call(e, 'GET', 'admin/quests', headers);
  assert.equal(list.json.items[0].data.name, 'Renamed Quest');
  assert.equal(list.json.items[0].data.xp, null);
  assert.equal(list.json.items[0].data.zenny, null);

  const versions = await call(e, 'GET', 'admin/quests/test-quest/versions', headers);
  assert.equal(versions.json.items.length, 1);
  assert.equal(versions.json.items[0].data.name, 'Test Quest');
});

test('delete hides from the board, trash lists it, restore brings it back', async () => {
  const e = env();
  const cookie = await login(e);
  const headers = { cookie };
  await call(e, 'POST', 'admin/quests', { body: quest(), ...headers });

  assert.equal((await call(e, 'DELETE', 'admin/quests/test-quest', headers)).status, 200);
  assert.equal((await call(e, 'GET', 'content/quests')).json.items.length, 0);
  assert.equal((await call(e, 'GET', 'admin/quests', headers)).json.items.length, 0);

  const trash = await call(e, 'GET', 'admin/quests/trash', headers);
  assert.equal(trash.json.items.length, 1);
  assert.equal((await call(e, 'POST', 'admin/quests/test-quest/restore', headers)).status, 200);
  assert.equal((await call(e, 'GET', 'admin/quests', headers)).json.items.length, 1);
});

test('a version can be restored', async () => {
  const e = env();
  const cookie = await login(e);
  const headers = { cookie };
  await call(e, 'POST', 'admin/quests', { body: quest(), ...headers });
  await call(e, 'PUT', 'admin/quests/test-quest', { body: quest({ name: 'Second Name' }), ...headers });

  const versions = await call(e, 'GET', 'admin/quests/test-quest/versions', headers);
  const restore = await call(e, 'POST', `admin/quests/test-quest/versions/${versions.json.items[0].id}/restore`, headers);
  assert.equal(restore.status, 200);

  const list = await call(e, 'GET', 'admin/quests', headers);
  assert.equal(list.json.items[0].data.name, 'Test Quest');
});

test('export downloads JSON and unknown routes are 404', async () => {
  const e = env();
  const cookie = await login(e);
  const exportResponse = await call(e, 'GET', 'admin/export', { cookie });
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get('content-disposition'), /attachment/);
  assert.equal((await call(e, 'GET', 'nope')).status, 404);
});

test('board views are counted and readable without a session', async () => {
  const e = env();
  assert.deepEqual((await call(e, 'GET', 'stats')).json, { views: 0 });

  assert.equal((await call(e, 'GET', 'content/quests')).status, 200);
  assert.equal((await call(e, 'GET', 'content/quests')).status, 200);
  assert.deepEqual((await call(e, 'GET', 'stats')).json, { views: 2 });

  // A missing migration must not take the board down; the counter just reads 0.
  e.DB.exec('DROP TABLE stats');
  assert.equal((await call(e, 'GET', 'content/quests')).status, 200);
  assert.deepEqual((await call(e, 'GET', 'stats')).json, { views: 0 });
});

test('login fails closed when a secret is missing', async () => {
  for (const missing of ['ADMIN_USER', 'ADMIN_PASSWORD', 'SESSION_SECRET']) {
    const e = { ...env(), [missing]: undefined };
    const response = await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: '' } });
    assert.notEqual(response.status, 200, `${missing} missing must not log in`);
    assert.equal(response.headers.get('set-cookie'), null, `${missing} missing must set no cookie`);
  }
});

test('failed login sets no cookie; admin routes reject missing, expired and tampered cookies', async () => {
  const e = env();
  const bad = await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'nope' } });
  assert.equal(bad.status, 401);
  assert.equal(bad.headers.get('set-cookie'), null);

  const cookie = await login(e);
  const expired = await createSessionToken('admin', secret, Date.now() - 9 * 60 * 60 * 1000);
  const tampered = `${cookie}x`;

  for (const [method, path] of [
    ['GET', 'admin/quests'],
    ['GET', 'admin/quests/trash'],
    ['GET', 'admin/export'],
    ['GET', 'admin/quests/test-quest/versions'],
    ['POST', 'admin/quests'],
    ['PUT', 'admin/quests/test-quest'],
    ['DELETE', 'admin/quests/test-quest'],
    ['POST', 'admin/quests/test-quest/restore'],
  ]) {
    assert.equal((await call(e, method, path)).status, 401, `${method} ${path} without cookie`);
    assert.equal((await call(e, method, path, { cookie: expired })).status, 401, `${method} ${path} expired`);
    assert.equal((await call(e, method, path, { cookie: tampered })).status, 401, `${method} ${path} tampered`);
  }
});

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

test('comments read publicly, write only when logged in, and normalize page keys', async () => {
  const e = env();
  const { cookie } = await signup(e, 'commenter', 'password123', '10.2.0.1');

  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'anon' } })).status, 401);
  assert.equal((await call(e, 'GET', 'comments', {})).status, 400);
  assert.equal((await call(e, 'GET', 'comments?page=/about.html')).status, 400);

  const post = await call(e, 'POST', 'comments', { body: { page: '/wilds/tutorials/quematrice', body: '  <b>tip</b>  ' }, cookie });
  assert.equal(post.status, 201);

  const list = await call(e, 'GET', 'comments?page=/wilds/tutorials/quematrice.html');
  assert.equal(list.status, 200);
  assert.equal(list.json.items.length, 1);
  assert.equal(list.json.items[0].username, 'commenter');
  assert.equal(list.json.items[0].body, '<b>tip</b>');
  assert.equal(list.json.items[0].is_admin, 0);

  e.DB.exec("UPDATE users SET disabled = 1 WHERE username = 'commenter'");
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'later' }, cookie })).status, 401);
});

test('comment length, rate limit and page rules hold', async () => {
  const e = env();
  const { cookie } = await signup(e, 'fast', 'password123', '10.2.0.2');
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'x'.repeat(1501) }, cookie })).status, 400);
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/tutorials/index', body: 'ghost' }, cookie })).status, 400);
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'first' }, cookie })).status, 201);
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'second' }, cookie })).status, 429);
  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/', body: 'root' }, cookie })).status, 400);
});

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

  assert.equal((await call(e, 'POST', 'comments', { body: { page: '/wilds/builds', body: 'from admin' }, cookie: adminCookie })).status, 201);
  const adminComment = (await call(e, 'GET', 'comments?page=/wilds/builds')).json.items[0];
  assert.equal(adminComment.username, 'admin');
  assert.equal(adminComment.is_admin, 1);
});

test('public profiles read, only the owner can update, and validation holds', async () => {
  const e = env();
  const { cookie } = await signup(e, 'hunter', 'password123', '10.5.0.1');

  assert.equal((await call(e, 'GET', 'profiles/ghost')).status, 404);
  let profile = (await call(e, 'GET', 'profiles/hunter')).json.profile;
  assert.equal(profile.username, 'hunter');
  assert.equal(profile.is_admin, false);
  assert.equal(profile.display_name, '');
  assert.equal(profile.hunter_rank, null);

  assert.equal((await call(e, 'PUT', 'profile', { body: { bio: 'x' } })).status, 401);

  const saved = await call(e, 'PUT', 'profile', {
    cookie,
    body: {
      display_name: 'Ace Hunter', bio: 'Bow main', hunter_rank: 120,
      platform: 'PlayStation 5', main_weapon: 'Bow',
      discord: 'ace#1234', youtube: 'https://youtube.com/@ace', website: 'https://example.com',
      avatar: 'data:image/jpeg;base64,AAAA',
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.profile.hunter_rank, 120);
  assert.equal(saved.json.profile.display_name, 'Ace Hunter');

  profile = (await call(e, 'GET', 'profiles/HUNTER')).json.profile;
  assert.equal(profile.bio, 'Bow main');
  assert.equal(profile.main_weapon, 'Bow');
  assert.equal(profile.avatar, 'data:image/jpeg;base64,AAAA');

  const base = { display_name: '', bio: '', hunter_rank: null, platform: '', main_weapon: '', discord: '', youtube: '', website: '', avatar: '' };
  const bad = async (patch) => (await call(e, 'PUT', 'profile', { cookie, body: { ...base, ...patch } })).status;
  assert.equal(await bad({ hunter_rank: 0 }), 400);
  assert.equal(await bad({ hunter_rank: 1000 }), 400);
  assert.equal(await bad({ hunter_rank: 1.5 }), 400);
  assert.equal(await bad({ platform: 'Switch' }), 400);
  assert.equal(await bad({ main_weapon: 'Nunchaku' }), 400);
  assert.equal(await bad({ website: 'javascript:alert(1)' }), 400);
  assert.equal(await bad({ avatar: 'data:image/svg+xml;base64,AAAA' }), 400);
  assert.equal(await bad({ bio: 'x'.repeat(401) }), 400);
  assert.equal((await call(e, 'PUT', 'profile', { cookie, body: { ...base, avatar: `data:image/jpeg;base64,${'A'.repeat(140001)}` } })).status, 400);

  e.DB.exec("UPDATE users SET disabled = 1 WHERE username = 'hunter'");
  assert.equal((await call(e, 'PUT', 'profile', { cookie, body: base })).status, 401);
});

test('signup cannot take the admin username before bootstrap', async () => {
  const e = env();
  assert.equal((await signup(e, 'admin', 'password123', '10.4.0.1')).status, 409);
  assert.equal((await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'password123' } })).status, 401);
  assert.equal((await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'admin' } })).status, 200);
});

test('bootstrap invalidates a session issued before the admin row was promoted', async () => {
  const e = env();
  const stored = await hashPassword('squatterpass');
  e.DB.exec(`INSERT INTO users (username, password_hash) VALUES ('admin', '${stored}')`);
  const oldCookie = `hb_session=${await createSessionToken('admin', secret, Date.now(), 0)}`;

  assert.equal((await call(e, 'GET', 'auth/session', { cookie: oldCookie })).status, 200);
  assert.equal((await call(e, 'POST', 'auth/login', { body: { username: 'admin', password: 'admin' } })).status, 200);
  assert.equal((await call(e, 'GET', 'auth/session', { cookie: oldCookie })).status, 401);
  assert.equal((await call(e, 'GET', 'admin/users', { cookie: oldCookie })).status, 401);
});

test('a password reset and a disable both invalidate the old session', async () => {
  const e = env();
  const adminCookie = await login(e);
  const reset = await signup(e, 'victim', 'password123', '10.4.0.2');
  assert.equal((await call(e, 'GET', 'auth/session', { cookie: reset.cookie })).status, 200);
  await call(e, 'PUT', 'admin/users/victim', { body: { password: 'newpassword1' }, cookie: adminCookie });
  assert.equal((await call(e, 'GET', 'auth/session', { cookie: reset.cookie })).status, 401);

  const second = await login(e, 'victim', 'newpassword1', '10.4.0.3');
  await call(e, 'PUT', 'admin/users/victim', { body: { disabled: true }, cookie: adminCookie });
  await call(e, 'PUT', 'admin/users/victim', { body: { disabled: false }, cookie: adminCookie });
  assert.equal((await call(e, 'GET', 'auth/session', { cookie: second })).status, 401);
});

test('malformed and oversized bodies are client errors; unknown slugs are 404', async () => {
  const e = env();
  const cookie = await login(e);

  assert.equal((await call(e, 'POST', 'admin/quests', { raw: '{not json', cookie })).status, 400);
  assert.equal((await call(e, 'POST', 'admin/quests', { raw: JSON.stringify(quest({ note: 'x'.repeat(5000) })), cookie })).status, 413);
  assert.equal((await call(e, 'PUT', 'admin/quests/test-quest', { raw: '{not json', cookie })).status, 400);
  assert.equal((await call(e, 'PUT', 'admin/quests/nope', { body: quest(), cookie })).status, 404);
  assert.equal((await call(e, 'POST', 'auth/login', { raw: 'null' })).status, 400);
});