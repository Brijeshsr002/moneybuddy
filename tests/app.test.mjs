import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FakeDrive, freshData, engineFor, ctx, expense, tick } from './helpers.mjs';
import { opCreateTx, opUpdateTx, opDeleteTx, opMarkRead, opUpdateSettings, opUpsertAccount } from '../public/js/core/model.js';
import { merge, covers, fingerprint } from '../public/js/core/merge.js';
import { summarize, accountBalances, series, goalProgress } from '../public/js/core/money.js';
import { unreadFor, pickNewAlerts, formatEvent } from '../public/js/core/notify.js';
import { permissionPlan } from '../public/js/push.js';
import { memoryCache } from '../public/js/storage/cache.js';
import { parseAmount, formatINR } from '../public/js/core/util.js';

async function pair() {
  const drive = new FakeDrive(freshData());
  const koshika = engineFor(drive, 'me');
  const brijesh = engineFor(drive, 'brijesh');
  await koshika.pull();
  await brijesh.pull();
  return { drive, koshika, brijesh };
}

// ---------- both directions ----------

test('Koshika pays -> Brijesh is notified, Koshika is not', async () => {
  const { koshika, brijesh } = await pair();
  const r = await koshika.commit(opCreateTx(expense({ amount: 45000, category: 'Groceries', scope: 'Shared' }), ctx('me')));
  assert.equal(r.eventIds.length, 1);
  await brijesh.pull();
  const forB = unreadFor(brijesh.data, 'brijesh');
  assert.equal(forB.length, 1);
  assert.equal(unreadFor(brijesh.data, 'me').length, 0, 'payer does not get their own alert');
  const n = formatEvent(forB[0], { names: { me: 'Koshika', brijesh: 'Brijesh' } });
  assert.equal(n.title, 'New payment added');
  assert.match(n.body, /^Koshika recorded ₹450 for Groceries · Shared · 16 Dec 2026 · added /);
  assert.match(n.url, /^\/#\/tx\/tx_/);
});

test('Brijesh pays -> Koshika is notified, Brijesh is not', async () => {
  const { koshika, brijesh } = await pair();
  await brijesh.commit(opCreateTx(expense({ payer: 'brijesh', accountId: 'acc_br_1', amount: 30000, category: 'Home supplies', scope: 'Home' }), ctx('brijesh')));
  await koshika.pull();
  const forK = unreadFor(koshika.data, 'me');
  assert.equal(forK.length, 1);
  assert.equal(unreadFor(koshika.data, 'brijesh').length, 0);
  const n = formatEvent(forK[0], { names: { me: 'Koshika', brijesh: 'Brijesh' } });
  assert.match(n.body, /^Brijesh recorded ₹300 for Home supplies · Home/);
});

test('marking read syncs to the other device and clears the badge', async () => {
  const { koshika, brijesh } = await pair();
  const r = await koshika.commit(opCreateTx(expense(), ctx('me')));
  const brijeshPhone2 = engineFor(brijesh.adapter, 'brijesh');
  await brijesh.pull();
  await brijesh.commit(opMarkRead('brijesh', r.eventIds));
  await brijeshPhone2.pull();
  assert.equal(unreadFor(brijeshPhone2.data, 'brijesh').length, 0);
});

// ---------- duplicate prevention ----------

test('syncing and refreshing many times never duplicates events or alerts', async () => {
  const { koshika, brijesh } = await pair();
  await koshika.commit(opCreateTx(expense(), ctx('me')));
  const alerted = new Set();
  let shown = 0;
  for (let i = 0; i < 5; i++) {
    await brijesh.pull();
    await koshika.pull();
    const fresh = pickNewAlerts(unreadFor(brijesh.data, 'brijesh'), alerted);
    shown += fresh.length;
    fresh.forEach((e) => alerted.add(e.id));
  }
  assert.equal(shown, 1);
  assert.equal(brijesh.data.events.length, 1);
  assert.equal(brijesh.data.transactions.length, 1);
});

test('re-applying the same save (retry) is a no-op', async () => {
  const { koshika, drive } = await pair();
  const op = opCreateTx(expense(), ctx('me'));
  const a = await koshika.commit(op);
  const b = await koshika.commit(op);
  assert.equal(drive.data.transactions.length, 1);
  assert.equal(drive.data.events.length, 1);
  assert.deepEqual(a.eventIds, b.eventIds);
  assert.equal(b.already, true);
});

// ---------- permission denied fallback ----------

test('notification permission denied: no re-prompt, in-app alerts still listed', async () => {
  const denied = permissionPlan({ supported: true, permission: 'denied' }, { askedBefore: true });
  assert.deepEqual(denied, { mode: 'in-app', prompt: false, reason: 'denied' });
  assert.equal(permissionPlan({ supported: true, permission: 'default' }, { askedBefore: true }).prompt, false, 'never nag after asking once');
  assert.equal(permissionPlan({ supported: true, permission: 'default' }, { askedBefore: false }).prompt, true);
  assert.equal(permissionPlan({ supported: false, permission: 'unsupported', needsInstall: true }).reason, 'install-first');
  const { koshika, brijesh } = await pair();
  await koshika.commit(opCreateTx(expense(), ctx('me')));
  await brijesh.pull();
  assert.equal(unreadFor(brijesh.data, 'brijesh').length, 1);
});

// ---------- offline / stale cache ----------

test('offline: shows cached copy marked stale, and refuses to save', async () => {
  const drive = new FakeDrive(freshData());
  const cache = memoryCache();
  const first = engineFor(drive, 'me', cache);
  await first.pull();
  await first.commit(opCreateTx(expense(), ctx('me')));

  // App opened again with no internet
  drive.offline = true;
  const reopened = engineFor(drive, 'me', cache);
  assert.equal(await reopened.loadCache(), true);
  assert.equal(reopened.status.state, 'cached');
  assert.equal(reopened.status.stale, true);
  assert.ok(reopened.status.lastSynced);
  assert.equal(reopened.data.transactions.length, 1);

  await assert.rejects(reopened.pull(), { name: 'NetworkError' });
  assert.equal(reopened.status.state, 'offline');
  assert.equal(reopened.status.stale, true);

  const before = drive.writes;
  await assert.rejects(reopened.commit(opCreateTx(expense(), ctx('me'))), { name: 'NetworkError' });
  assert.equal(drive.writes, before, 'nothing written');
  assert.equal(drive.data.events.length, 1, 'no notification for an unsaved entry');

  drive.offline = false;
  await reopened.pull();
  assert.equal(reopened.status.stale, false);
  assert.equal(reopened.status.state, 'synced');
});

// ---------- concurrent updates ----------

test('both save at the same moment: neither entry is lost', async () => {
  const { drive, koshika, brijesh } = await pair();
  // Brijesh's save lands in the gap between Koshika's version check and upload.
  drive.hooks.afterCheck = async () => {
    await brijesh.commit(opCreateTx(expense({ payer: 'brijesh', accountId: 'acc_br_1', category: 'Fuel' }), ctx('brijesh')));
  };
  await koshika.commit(opCreateTx(expense({ category: 'Groceries' }), ctx('me')));
  // Koshika's upload overwrote Brijesh's. Brijesh's phone still knows it and repairs on next sync.
  await brijesh.pull();
  await koshika.pull();
  const cats = (d) => d.transactions.map((t) => t.category).sort();
  assert.deepEqual(cats(drive.data), ['Fuel', 'Groceries']);
  assert.deepEqual(cats(koshika.data), ['Fuel', 'Groceries']);
  assert.equal(drive.data.events.length, 2);
  assert.equal(unreadFor(drive.data, 'me').length, 1);
  assert.equal(unreadFor(drive.data, 'brijesh').length, 1);
});

test('version check: a save after someone else saved merges instead of overwriting', async () => {
  const { drive, koshika, brijesh } = await pair();
  await brijesh.commit(opCreateTx(expense({ payer: 'brijesh', accountId: 'acc_br_2' }), ctx('brijesh')));
  // Koshika has not pulled since; her save must still keep Brijesh's entry.
  await koshika.commit(opCreateTx(expense(), ctx('me')));
  assert.equal(drive.data.transactions.length, 2);
});

test('editing an entry someone else just edited is refused, not overwritten', async () => {
  const { koshika, brijesh } = await pair();
  const { txId } = await koshika.commit(opCreateTx(expense({ category: 'Groceries' }), ctx('me')));
  await brijesh.pull();
  await koshika.commit(opUpdateTx(txId, 1, { amount: 50000 }, ctx('me')));
  await assert.rejects(brijesh.commit(opUpdateTx(txId, 1, { amount: 99900 }, ctx('brijesh'))), { name: 'ConflictError' });
  assert.equal(brijesh.data.transactions[0].amount, 50000);
});

// ---------- payment event rules ----------

test('edit: no new-payment alert by default; optional updated alert', async () => {
  const { koshika, brijesh } = await pair();
  const { txId } = await koshika.commit(opCreateTx(expense(), ctx('me')));
  await koshika.commit(opUpdateTx(txId, 1, { amount: 46000 }, ctx('me')));
  await brijesh.pull();
  assert.equal(unreadFor(brijesh.data, 'brijesh').length, 1, 'only the original alert');
  assert.equal(brijesh.data.events.length, 2, 'edit still recorded in history');
  await koshika.commit(opUpdateSettings({ notifyOnEdit: true }, ctx('me')));
  await koshika.commit(opUpdateTx(txId, 2, { amount: 47000 }, ctx('me')));
  await brijesh.pull();
  const u = unreadFor(brijesh.data, 'brijesh');
  assert.equal(u.length, 2);
  assert.equal(formatEvent(u[0]).title, 'Payment updated');
});

test('delete keeps a tombstone and a correction event, and alerts the other person', async () => {
  const { koshika, brijesh } = await pair();
  const { txId } = await koshika.commit(opCreateTx(expense(), ctx('me')));
  await koshika.commit(opDeleteTx(txId, 1, 'entered twice', ctx('me')));
  await brijesh.pull();
  const t = brijesh.data.transactions.find((x) => x.id === txId);
  assert.equal(t.deleted, true);
  assert.equal(t.deleteReason, 'entered twice');
  assert.ok(brijesh.data.events.some((e) => e.type === 'tx.deleted'));
  assert.equal(formatEvent(unreadFor(brijesh.data, 'brijesh')[0]).title, 'Payment deleted');
  assert.equal(summarize(brijesh.data).expense, 0);
});

test('transfer between own accounts: no alert (setting), and not counted as spending', async () => {
  const { koshika, brijesh } = await pair();
  await koshika.commit(opCreateTx({ id: 'tx_t1', kind: 'transfer', amount: 500000, date: '2026-12-16', payer: 'me', accountId: 'acc_me_main', toAccountId: 'acc_me_savings', scope: 'Personal', category: 'Transfer', note: '' }, ctx('me')));
  await brijesh.pull();
  assert.equal(unreadFor(brijesh.data, 'brijesh').length, 0);
  assert.deepEqual([summarize(brijesh.data).income, summarize(brijesh.data).expense], [0, 0]);
  const bal = accountBalances(brijesh.data);
  assert.equal(bal.get('acc_me_main'), -500000);
  assert.equal(bal.get('acc_me_savings'), 500000);
  // Transfer into the shared Home fund is not internal, so it alerts.
  await koshika.commit(opCreateTx({ id: 'tx_t2', kind: 'transfer', amount: 100000, date: '2026-12-16', payer: 'me', accountId: 'acc_me_main', toAccountId: 'acc_home', scope: 'Personal', category: 'Transfer', note: '' }, ctx('me')));
  await brijesh.pull();
  assert.equal(unreadFor(brijesh.data, 'brijesh').length, 1);
});

test('invalid entry: nothing saved, no notification', async () => {
  const { koshika, drive } = await pair();
  await assert.rejects(koshika.commit(opCreateTx(expense({ amount: 0 }), ctx('me'))), { name: 'ValidationError' });
  await assert.rejects(koshika.commit(opCreateTx(expense({ accountId: 'acc_br_1' }), ctx('me'))), /belongs to the other person/);
  await assert.rejects(koshika.commit(opCreateTx(expense({ date: '2026-02-30' }), ctx('me'))), { name: 'ValidationError' });
  assert.equal(drive.data.transactions.length, 0);
  assert.equal(drive.data.events.length, 0);
});

// ---------- calculations ----------

test('totals: notifications and edits never double count', async () => {
  const { koshika, brijesh } = await pair();
  await koshika.commit(opCreateTx(expense({ kind: 'income', category: 'Salary', amount: 4500000, scope: 'Personal' }), ctx('me')));
  const { txId } = await koshika.commit(opCreateTx(expense({ amount: 45000, scope: 'Shared' }), ctx('me')));
  await brijesh.commit(opCreateTx(expense({ payer: 'brijesh', accountId: 'acc_br_1', amount: 30000, scope: 'Home', category: 'Home supplies' }), ctx('brijesh')));
  await koshika.commit(opUpdateTx(txId, 1, { amount: 50000 }, ctx('me')));
  await koshika.pull();
  const d = koshika.data;
  assert.deepEqual(summarize(d), { income: 4500000, expense: 80000, savings: 4420000, transfers: 0, savingsRate: 4420000 / 4500000 });
  assert.equal(summarize(d, { view: 'me' }).expense, 50000);
  assert.equal(summarize(d, { view: 'brijesh' }).expense, 30000);
  assert.equal(summarize(d, { view: 'together' }).expense, 80000, 'Shared + Home');
  // Removing all notification events changes nothing.
  const noEvents = { ...d, events: [] };
  assert.deepEqual(summarize(noEvents), summarize(d));
});

test('monthly, quarterly and yearly series', async () => {
  const { koshika } = await pair();
  await koshika.commit(opCreateTx(expense({ date: '2026-10-05', amount: 10000 }), ctx('me')));
  await koshika.commit(opCreateTx(expense({ date: '2026-12-05', amount: 20000 }), ctx('me')));
  await koshika.commit(opCreateTx(expense({ date: '2025-06-01', amount: 5000 }), ctx('me')));
  const m = series(koshika.data, { period: 'month', count: 3, today: '2026-12-16' });
  assert.deepEqual(m.map((x) => [x.key, x.expense]), [['2026-10', 10000], ['2026-11', 0], ['2026-12', 20000]]);
  const q = series(koshika.data, { period: 'quarter', count: 2, today: '2026-12-16' });
  assert.deepEqual(q.map((x) => [x.key, x.expense]), [['2026-Q3', 0], ['2026-Q4', 30000]]);
  const y = series(koshika.data, { period: 'year', count: 2, today: '2026-12-16' });
  assert.deepEqual(y.map((x) => [x.key, x.expense]), [['2025', 5000], ['2026', 30000]]);
});

test('savings goal milestones', () => {
  const bal = new Map([['a', 600000]]);
  const p = goalProgress({ accountIds: ['a'], target: 1000000 }, bal);
  assert.equal(p.pct, 60);
  assert.deepEqual(p.reached, [25, 50]);
  assert.equal(p.next, 75);
  assert.equal(p.toNext, 150000);
});

test('amount parsing is exact', () => {
  assert.equal(parseAmount('450'), 45000);
  assert.equal(parseAmount('1,250.5'), 125050);
  assert.equal(parseAmount('0.1'), 10);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('12.345'), null);
  assert.equal(parseAmount('-5'), null);
  assert.equal(formatINR(12345678), '₹1,23,456.78');
});

// ---------- merge properties ----------

test('merge is order-independent and repeat-safe; restore replaces old copies', async () => {
  const { koshika, brijesh } = await pair();
  await koshika.commit(opCreateTx(expense(), ctx('me')));
  const a = JSON.parse(JSON.stringify(koshika.data));
  await brijesh.commit(opCreateTx(expense({ payer: 'brijesh', accountId: 'acc_br_1' }), ctx('brijesh')));
  const b = JSON.parse(JSON.stringify(brijesh.data));
  a.transactions.push({ ...expense({ id: 'tx_only_a' }), version: 1, updatedAt: tick(), createdAt: tick(), createdBy: 'me', deleted: false });
  assert.equal(fingerprint(merge(a, b)), fingerprint(merge(b, a)));
  assert.equal(fingerprint(merge(merge(a, b), b)), fingerprint(merge(a, b)));
  assert.ok(covers(merge(a, b), a) && covers(merge(a, b), b));
  const restored = { ...JSON.parse(JSON.stringify(a)), transactions: [], epoch: { id: 'ep_new', at: '2027-01-01T00:00:00.000Z' } };
  assert.equal(merge(b, restored).transactions.length, 0, 'newer epoch wins wholesale');
});

test('account owner cannot change once it has transactions', async () => {
  const { koshika } = await pair();
  await koshika.commit(opCreateTx(expense(), ctx('me')));
  const acc = koshika.data.accounts.find((a) => a.id === 'acc_me_main');
  await assert.rejects(koshika.commit(opUpsertAccount({ ...acc, owner: 'brijesh' }, ctx('me'))), /owner cannot change/);
});
