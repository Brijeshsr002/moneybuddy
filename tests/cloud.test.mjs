import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudCore, HttpError } from '../server/cloudcore.mjs';
import { createPushCore } from '../server/pushcore.mjs';
import { emptyData } from '../public/js/core/model.js';

// In-memory stand-in for a Netlify Blobs store, with the same conditional-write rules.
function fakeBlobs() {
  const m = new Map();
  let n = 0;
  return {
    m,
    async getWithMetadata(k) { const e = m.get(k); return e ? { data: structuredClone(e.data), etag: e.etag, metadata: e.metadata } : null; },
    async setJSON(k, data, o = {}) {
      const cur = m.get(k);
      if (o.onlyIfNew && cur) return { modified: false };
      if (o.onlyIfMatch && (!cur || cur.etag !== o.onlyIfMatch)) return { modified: false };
      const etag = 'e' + (++n);
      m.set(k, { data: structuredClone(data), etag, metadata: o.metadata || {} });
      return { modified: true, etag };
    },
    async list({ prefix }) { return { blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
    async delete(k) { m.delete(k); },
  };
}
const data0 = () => emptyData({ now: '2026-12-01T00:00:00Z', actor: 'me', epochId: 'ep1' });
const fam = (o) => 'Family ' + Buffer.from(JSON.stringify(o)).toString('base64url');
const K = (o = {}) => fam({ pass: 'tiger-mango-42', who: 'me', pin: '1111', ...o });
const B = (o = {}) => fam({ pass: 'tiger-mango-42', who: 'brijesh', pin: '2222', ...o });
const PASS = K({ claim: true });

test('cloud: passcode is required and checked', async () => {
  const core = createCloudCore({ store: fakeBlobs(), passcode: 'tiger-mango-42' });
  await assert.rejects(core.checkKey('', 'ip1'), (e) => e instanceof HttpError && e.status === 401);
  await assert.rejects(core.checkKey(K({ pass: 'wrong' }), 'ip1'), (e) => e.status === 401);
  await assert.rejects(core.checkKey('Passcode tiger-mango-42', 'ip1'), (e) => e.status === 401); // old style: no PIN
  await core.checkKey(PASS, 'ip1');
  await core.checkKey(K({ pass: ' tiger-mango-42 ' }), 'ip1'); // spaces around are ignored
  const off = createCloudCore({ store: fakeBlobs(), passcode: '' });
  await assert.rejects(off.checkKey(PASS, 'ip1'), (e) => e.status === 503);
});

test('cloud: 10 wrong passcodes lock that caller for the window, others still work', async () => {
  let t = Date.parse('2026-12-16T10:00:00Z');
  const core = createCloudCore({ store: fakeBlobs(), passcode: 'tiger-mango-42', now: () => new Date(t) });
  for (let i = 0; i < 10; i++) await assert.rejects(core.checkKey(K({ pass: 'nope' }), 'bad-ip'));
  await assert.rejects(core.checkKey(PASS, 'bad-ip'), (e) => e.status === 429);
  await core.checkKey(PASS, 'good-ip');
  t += 16 * 60 * 1000;
  await core.checkKey(PASS, 'bad-ip');
});

test('cloud: create once, read, and conditional saves stop overwrites', async () => {
  const core = createCloudCore({ store: fakeBlobs(), passcode: 'x' });
  assert.deepEqual(await core.meta(), { version: 0 });
  assert.equal((await core.create({ data: data0() })).version, 1);
  await assert.rejects(core.create({ data: data0() }), (e) => e.status === 409);
  const r = await core.read();
  assert.equal(r.version, 1);
  assert.equal((await core.write({ data: r.data, expectedVersion: 1 })).version, 2);
  // A phone that still thinks it is at version 1 is refused (it must merge and retry).
  await assert.rejects(core.write({ data: r.data, expectedVersion: 1 }), (e) => e.status === 409);
  await assert.rejects(core.write({ data: { hello: 1 }, expectedVersion: 2 }), (e) => e.status === 422);
  assert.equal((await core.meta()).version, 2);
});

test('cloud: a save that loses a race is refused even with the right version number', async () => {
  const blobs = fakeBlobs();
  const core = createCloudCore({ store: blobs, passcode: 'x' });
  await core.create({ data: data0() });
  // Another phone writes between our read and our write.
  const realSet = blobs.setJSON;
  let raced = false;
  blobs.setJSON = async (k, d, o) => {
    if (k === 'shared' && !raced) { raced = true; await realSet('shared', d, { metadata: { version: 2 } }); }
    return realSet(k, d, o);
  };
  await assert.rejects(core.write({ data: data0(), expectedVersion: 1 }), (e) => e.status === 409);
});

test('cloud: first save of each day keeps a backup, only 30 are kept', async () => {
  let day = 1;
  const blobs = fakeBlobs();
  const core = createCloudCore({ store: blobs, passcode: 'x', now: () => new Date(Date.UTC(2026, 0, day, 12)) });
  await core.create({ data: data0() });
  for (; day <= 35; day++) {
    const v = (await core.meta()).version;
    await core.write({ data: data0(), expectedVersion: v });
    await core.write({ data: data0(), expectedVersion: v + 1 }); // second save the same day: no new backup
  }
  const { backups } = await core.backups();
  assert.equal(backups.length, 30);
  assert.equal(backups[0], '2026-02-04');
  assert.equal((await core.readBackup({ day: backups[0] })).data.app, 'money-buddies');
  await assert.rejects(core.readBackup({ day: '../shared' }), (e) => e.status === 400);
});

test('alerts in passcode mode: right passcode and a chosen profile are needed', async () => {
  const blobs = fakeBlobs();
  const cloud = createCloudCore({ store: blobs, passcode: 'tiger-mango-42' });
  const d = data0();
  d.events.push({ id: 'evt_abc1', actor: 'me', notify: true, recipients: ['brijesh'], type: 'tx.created', at: '2026-12-01T00:00:00Z', txId: 't1', summary: { kind: 'expense', amount: 1000, category: 'Food & dining', note: '', scope: 'Personal', date: '2026-12-01', payer: 'me' } });
  await cloud.create({ data: d });
  const kv = new Map();
  const store = { get: async (k) => kv.get(k) ?? null, set: async (k, v) => { kv.set(k, v); }, claim: async (k, v) => (kv.has(k) ? false : (kv.set(k, v), true)), list: async (p) => [...kv.keys()].filter((k) => k.startsWith(p)) };
  const sent = [];
  const core = createPushCore({ store, sendPush: async (s, p) => { sent.push(JSON.parse(p)); }, cloud, caller: 'ip1', fetchFn: () => { throw new Error('Google must not be called'); } });
  const sub = { endpoint: 'https://push.example/abc', keys: { p256dh: 'k', auth: 'a' } };
  await cloud.checkKey(B({ claim: true }), 'ip1');
  await assert.rejects(core.subscribe({ auth: B({ pass: 'wrong' }), body: { subscription: sub } }), (e) => e.status === 401);
  // The profile in the body is ignored: who you are comes from your PIN.
  assert.equal((await core.subscribe({ auth: B(), body: { profile: 'me', subscription: sub } })).profile, 'brijesh');
  // Brijesh cannot send an alert for Koshika's entry.
  await assert.rejects(core.notify({ auth: B(), body: { eventId: 'evt_abc1' } }), (e) => e.status === 403);
  const r = await core.notify({ auth: PASS, body: { profile: 'me', eventId: 'evt_abc1' } });
  assert.equal(r.sent, 1);
  assert.equal(sent.length, 1);
  // Sent once only.
  assert.equal((await core.notify({ auth: PASS, body: { profile: 'me', eventId: 'evt_abc1' } })).skipped, 'already-sent');
  assert.ok(kv.has('files/cloud'));
});

test('cloud: each person has their own PIN, set once, needed to act as them', async () => {
  const blobs = fakeBlobs();
  const core = createCloudCore({ store: blobs, passcode: 'tiger-mango-42' });
  // No PIN yet and not connecting: refused.
  await assert.rejects(core.checkKey(K(), 'ip1'), (e) => e.status === 401 && /no PIN yet/.test(e.message));
  // Bad PIN shape and bad person.
  await assert.rejects(core.checkKey(K({ pin: '12', claim: true }), 'ip1'), (e) => e.status === 401);
  await assert.rejects(core.checkKey(K({ who: 'someone', claim: true }), 'ip1'), (e) => e.status === 401);
  // Koshika sets her PIN on connect; it is stored hashed.
  assert.deepEqual(await core.checkKey(K({ claim: true }), 'ip1'), { profile: 'me', pinCreated: true });
  assert.ok(!JSON.stringify(blobs.m.get('pin/me').data).includes('1111'));
  assert.equal((await core.checkKey(K(), 'ip1')).profile, 'me');
  // Someone with the family passcode cannot take over Koshika with another PIN, even with claim.
  await assert.rejects(core.checkKey(K({ pin: '9999', claim: true }), 'ip2'), (e) => e.status === 401 && /Wrong PIN for Koshika/.test(e.message));
  // Brijesh has his own PIN.
  assert.equal((await core.checkKey(B({ claim: true }), 'ip1')).pinCreated, true);
  await assert.rejects(core.checkKey(B({ pin: '1111' }), 'ip1'), (e) => e.status === 401);
  // Wrong PINs count toward the lockout.
  for (let i = 0; i < 10; i++) await assert.rejects(core.checkKey(K({ pin: '0000' }), 'guess-ip'));
  await assert.rejects(core.checkKey(K(), 'guess-ip'), (e) => e.status === 429);
  // The owner can reset a forgotten PIN.
  await core.resetPin('me');
  assert.equal((await core.checkKey(K({ pin: '4321', claim: true }), 'ip1')).pinCreated, true);
});
