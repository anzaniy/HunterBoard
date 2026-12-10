// Integration test for the Pages Function using node:sqlite as the D1 stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[path]].js';
import { createSessionToken } from '../lib/auth.mjs';

const migration = readFileSync(new URL('../migrations/0001_content.sql', import.meta.url), 'utf8');
const statsMigration = readFileSync(new URL('../migrations/0002_stats.sql', import.meta.url), 'utf8');
const secret = 'test-secret';

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(migration);
  sqlite.exec(statsMigration);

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

const call = async (e, method, path, { body, raw, cookie } = {}) => {
  const request = new Request(`http://localhost/api/${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: cookie || '' },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await onRequest({ request, env: e, params: { path: path.split('/') } });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON download */ }
  return { status: response.status, json, text, headers: response.headers };
};

const login = async (e) => {
  const response = await call(e, 'POST', 'admin/login', { body: { username: 'admin', password: 'admin' } });
  return response.headers.get('set-cookie').split(';')[0];
};

const quest = (overrides = {}) => ({
  name: 'Test Quest', type: 'EVENT', stars: 3, hr: 10, xp: 100, zenny: 1000, time: 20,
  objective: 'Hunt it', target: 'Quematrice', monsters: [{ name: 'Quematrice', hp: null }],
  unique: 'Materials', rewards: ['Materials'], source: null, ...overrides,
});

test('login rejects bad credentials and accepts the .dev.vars pair', async () => {
  const e = env();
  assert.equal((await call(e, 'POST', 'admin/login', { body: { username: 'admin', password: 'nope' } })).status, 401);
  const ok = await call(e, 'POST', 'admin/login', { body: { username: 'admin', password: 'admin' } });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie').split(';')[0];

  assert.equal((await call(e, 'GET', 'admin/session', { cookie })).json.user, 'admin');
  assert.equal((await call(e, 'GET', 'admin/session')).status, 401);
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
    const response = await call(e, 'POST', 'admin/login', { body: { username: 'admin', password: '' } });
    assert.notEqual(response.status, 200, `${missing} missing must not log in`);
    assert.equal(response.headers.get('set-cookie'), null, `${missing} missing must set no cookie`);
  }
});

test('failed login sets no cookie; admin routes reject missing, expired and tampered cookies', async () => {
  const e = env();
  const bad = await call(e, 'POST', 'admin/login', { body: { username: 'admin', password: 'nope' } });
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

test('malformed and oversized bodies are client errors; unknown slugs are 404', async () => {
  const e = env();
  const cookie = await login(e);

  assert.equal((await call(e, 'POST', 'admin/quests', { raw: '{not json', cookie })).status, 400);
  assert.equal((await call(e, 'POST', 'admin/quests', { raw: JSON.stringify(quest({ note: 'x'.repeat(5000) })), cookie })).status, 413);
  assert.equal((await call(e, 'PUT', 'admin/quests/test-quest', { raw: '{not json', cookie })).status, 400);
  assert.equal((await call(e, 'PUT', 'admin/quests/nope', { body: quest(), cookie })).status, 404);
  assert.equal((await call(e, 'POST', 'admin/login', { raw: 'null' })).status, 400);
});