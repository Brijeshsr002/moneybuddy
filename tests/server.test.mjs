import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData } from '../public/js/core/model.js';
import { authHeader } from '../public/js/storage/cloud.js';

// A stand-in for the Upstash REST service, with the same command rules.
const db = new Map();
function upstash(args) {
  const [c, ...a] = args;
  if (c === 'HMGET') return a.slice(1).map((f) => db.get(a[0])?.[f] ?? null);
  if (c === 'HGET') return db.get(a[0])?.[a[1]] ?? null;
  if (c === 'DEL') return db.delete(a[0]) ? 1 : 0;
  if (c === 'SCAN') { const p = a[2].slice(0, -1); return ['0', [...db.keys()].filter((k) => k.startsWith(p))]; }
  if (c === 'EVAL') { const [, , k, v, m, e, mode, match] = a; if (mode === 'new' && db.has(k)) return 0; if (mode === 'match' && db.get(k)?.e !== match) return 0; db.set(k, { v, m, e }); return 1; }
  throw new Error('unknown ' + c);
}
globalThis.fetch = async (url, o) => { assert.equal(o.headers.Authorization, 'Bearer tok'); return new Response(JSON.stringify({ result: upstash(JSON.parse(o.body)) })); };

const { handle } = await import('../server/router.mjs');
const call = async (path, { method = 'GET', body, creds, auth } = {}) => {
  const r = await handle(new Request('https://x.test' + path, { method, headers: { 'x-real-ip': '1.2.3.4', ...(creds ? { Authorization: authHeader(creds) } : auth ? { Authorization: auth } : {}) }, body: body && JSON.stringify(body) }));
  return { status: r.status, ...(await r.json()) };
};
const me = { pass: 'four random words', who: 'brijesh', pin: '1234' };

test('says clearly when the database is not connected', async () => {
  process.env.FAMILY_PASSCODE = me.pass;
  assert.equal((await call('/api/push-config')).cloud, false);
  const r = await call('/api/data?meta=1', { creds: me });
  assert.equal(r.status, 503); assert.match(r.error, /Upstash Redis/);
});

test('create, read, save, conflict, backup and a wrong PIN', async () => {
  process.env.KV_REST_API_URL = 'https://db.test'; process.env.KV_REST_API_TOKEN = 'tok';
  assert.equal((await call('/api/push-config')).cloud, true);
  assert.equal((await call('/api/index?fn=data&meta=1', { creds: { ...me, claim: true } })).version, 0); // the rewritten address works too
  const data = emptyData({ now: new Date().toISOString(), actor: 'brijesh', epochId: 'ep_1' });
  assert.equal((await call('/api/data', { method: 'POST', creds: me, body: { data } })).version, 1);
  assert.equal((await call('/api/data', { method: 'POST', creds: me, body: { data } })).status, 409);
  assert.equal((await call('/api/data', { method: 'PUT', creds: me, body: { data, expectedVersion: 1 } })).version, 2);
  assert.equal((await call('/api/data', { method: 'PUT', creds: me, body: { data, expectedVersion: 1 } })).status, 409);
  assert.equal((await call('/api/data?meta=1', { creds: me })).version, 2);
  assert.equal((await call('/api/data', { creds: me })).data.app, 'money-buddies');
  const { backups } = await call('/api/data?backups=1', { creds: me });
  assert.equal(backups.length, 1);
  assert.equal((await call('/api/data?backup=' + backups[0], { creds: me })).data.app, 'money-buddies');
  assert.equal((await call('/api/data', { creds: { ...me, pin: '9999' } })).status, 401);
  assert.equal((await call('/api/data')).status, 401);
});

test('daily jobs only run for Vercel, unknown calls are refused', async () => {
  assert.equal((await call('/api/cron-nightly')).status, 401);
  process.env.CRON_SECRET = 'abc';
  assert.equal((await call('/api/cron-nightly', { auth: 'Bearer wrong' })).status, 401);
  assert.equal((await call('/api/cron-nightly', { auth: 'Bearer abc' })).ok, true);
  assert.equal((await call('/api/constructor')).status, 404);
});
