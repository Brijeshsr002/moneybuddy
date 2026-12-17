import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPushCore } from '../netlify/lib/pushcore.mjs';
import { opCreateTx } from '../public/js/core/model.js';
import { freshData, ctx, expense } from './helpers.mjs';

const CLIENT = 'client-123.apps.googleusercontent.com';
const FILE = 'file_ABCDEFGHIJ';
const TOKENS = { tok_k: 'koshika@example.com', tok_b: 'brijesh@example.com', tok_x: 'stranger@example.com' };

function setup({ saved = true } = {}) {
  const data = freshData();
  data.profiles.me.email = 'koshika@example.com';
  data.profiles.brijesh.email = 'brijesh@example.com';
  const r = saved ? opCreateTx(expense({ amount: 45000, category: 'Groceries' }), ctx('me'))(data) : { eventIds: ['evt_notsaved'] };
  const kv = new Map();
  const store = {
    async get(k) { return kv.has(k) ? JSON.parse(kv.get(k)) : null; },
    async set(k, v) { kv.set(k, JSON.stringify(v)); },
    async claim(k, v) { if (kv.has(k)) return false; kv.set(k, JSON.stringify(v)); return true; },
  };
  const sent = [];
  const gone = new Set();
  const fetchFn = async (url, opts = {}) => {
    if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      const tok = new URL(url).searchParams.get('access_token');
      if (tok === 'tok_otherapp') return Response.json({ aud: 'someone-else', email: 'koshika@example.com', email_verified: 'true' });
      if (!TOKENS[tok]) return new Response('bad', { status: 400 });
      return Response.json({ aud: CLIENT, email: TOKENS[tok], email_verified: 'true' });
    }
    if (url.startsWith(`https://www.googleapis.com/drive/v3/files/${FILE}`)) {
      const tok = (opts.headers?.Authorization || '').replace('Bearer ', '');
      if (tok === 'tok_x') return new Response('no', { status: 404 });
      return Response.json(data);
    }
    return new Response('?', { status: 500 });
  };
  const core = createPushCore({
    fetchFn, store, clientId: CLIENT,
    sendPush: async (sub, payload) => {
      if (gone.has(sub.endpoint)) { const e = new Error('gone'); e.statusCode = 410; throw e; }
      sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
    },
  });
  const sub = (name) => ({ endpoint: `https://push.example.com/${name}`, keys: { p256dh: 'p', auth: 'a' } });
  return { core, data, eventId: r.eventIds[0], sent, gone, kv, sub };
}

const call = (core, action, tok, body) => core[action]({ auth: `Bearer ${tok}`, body });

test('push goes only to the other person, once', async () => {
  const { core, eventId, sent, sub } = setup();
  await call(core, 'subscribe', 'tok_b', { fileId: FILE, subscription: sub('brijesh-phone') });
  await call(core, 'subscribe', 'tok_k', { fileId: FILE, subscription: sub('koshika-phone') });
  const r1 = await call(core, 'notify', 'tok_k', { fileId: FILE, eventId });
  assert.equal(r1.sent, 1);
  assert.equal(sent[0].endpoint, 'https://push.example.com/brijesh-phone');
  assert.equal(sent[0].payload.title, 'New payment added');
  assert.match(sent[0].payload.body, /Koshika recorded ₹450 for Groceries · Shared/);
  const r2 = await call(core, 'notify', 'tok_k', { fileId: FILE, eventId });
  assert.equal(r2.skipped, 'already-sent');
  assert.equal(sent.length, 1, 'no duplicate on retry');
});

test('cannot alert about an entry that is not saved, or someone else\'s entry', async () => {
  const { core, eventId } = setup();
  await assert.rejects(call(core, 'notify', 'tok_k', { fileId: FILE, eventId: 'evt_missing123' }), { status: 404 });
  await assert.rejects(call(core, 'notify', 'tok_b', { fileId: FILE, eventId }), { status: 403 });
});

test('strangers and tokens from other apps are refused', async () => {
  const { core, eventId, sub } = setup();
  await assert.rejects(call(core, 'subscribe', 'tok_x', { fileId: FILE, subscription: sub('x') }), { status: 403 });
  await assert.rejects(call(core, 'notify', 'tok_otherapp', { fileId: FILE, eventId }), { status: 401 });
  await assert.rejects(core.notify({ auth: '', body: { fileId: FILE, eventId } }), { status: 401 });
  await assert.rejects(call(core, 'notify', 'tok_k', { fileId: '../etc', eventId }), { status: 400 });
});

test('expired device subscriptions are removed', async () => {
  const { core, eventId, gone, kv, sub } = setup();
  await call(core, 'subscribe', 'tok_b', { fileId: FILE, subscription: sub('old') });
  await call(core, 'subscribe', 'tok_b', { fileId: FILE, subscription: sub('new') });
  gone.add('https://push.example.com/old');
  const r = await call(core, 'notify', 'tok_k', { fileId: FILE, eventId });
  assert.equal(r.sent, 1);
  assert.equal(JSON.parse(kv.get(`subs/${FILE}/brijesh`)).length, 1);
});

test('subscribing the same device twice keeps one entry', async () => {
  const { core, kv, sub } = setup();
  await call(core, 'subscribe', 'tok_b', { fileId: FILE, subscription: sub('p1') });
  await call(core, 'subscribe', 'tok_b', { fileId: FILE, subscription: sub('p1') });
  assert.equal(JSON.parse(kv.get(`subs/${FILE}/brijesh`)).length, 1);
});
