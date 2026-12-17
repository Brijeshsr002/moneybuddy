// Tests for the later features: tips and goal plans, PDF reports, closing the
// day, email alerts, the 9 pm reminder and the 9 am missed-day alert.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPushCore, sendNightlyReminders, sendMissedDayAlerts } from '../netlify/lib/pushcore.mjs';
import { opCreateTx, opCloseDay, isClosed, opClaimReport, opSaveReport, opUpsertGoal, opUpdateSettings } from '../public/js/core/model.js';
import { merge } from '../public/js/core/merge.js';
import { accountBalances } from '../public/js/core/money.js';
import { spendingTips, goalPlan } from '../public/js/core/insights.js';
import { buildMonthlyReport, reportFileName } from '../public/js/core/report.js';
import { clone } from '../public/js/core/util.js';
import { freshData, ctx, expense } from './helpers.mjs';

const CLIENT = 'client-123.apps.googleusercontent.com';
const FILE = 'file_ABCDEFGHIJ';
const TOKENS = { tok_k: 'koshika@example.com', tok_b: 'brijesh@example.com' };

function server(data, { withMail = true } = {}) {
  const kv = new Map();
  const store = {
    async get(k) { return kv.has(k) ? JSON.parse(kv.get(k)) : null; },
    async set(k, v) { kv.set(k, JSON.stringify(v)); },
    async claim(k, v) { if (kv.has(k)) return false; kv.set(k, JSON.stringify(v)); return true; },
    async list(prefix) { return [...kv.keys()].filter((k) => k.startsWith(prefix)); },
  };
  const pushes = [];
  const mails = [];
  const sendPush = async (sub, payload) => { pushes.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) }); };
  const sendMail = withMail ? async (m) => { mails.push(m); } : null;
  const fetchFn = async (url) => {
    if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      const tok = new URL(url).searchParams.get('access_token');
      if (!TOKENS[tok]) return new Response('bad', { status: 400 });
      return Response.json({ aud: CLIENT, email: TOKENS[tok], email_verified: 'true' });
    }
    if (url.startsWith(`https://www.googleapis.com/drive/v3/files/${FILE}`)) return Response.json(data);
    return new Response('?', { status: 500 });
  };
  const core = createPushCore({ fetchFn, store, clientId: CLIENT, sendPush, sendMail, appUrl: 'https://mb.example.com' });
  const call = (action, tok, body) => core[action]({ auth: `Bearer ${tok}`, body });
  const sub = (name) => ({ endpoint: `https://push.example.com/${name}`, keys: { p256dh: 'p', auth: 'a' } });
  return { core, call, store, pushes, mails, sendPush, sendMail, sub };
}

function linked() {
  const d = freshData();
  d.profiles.me.email = 'koshika@example.com';
  d.profiles.brijesh.email = 'brijesh@example.com';
  return d;
}

// ---------------- tips and goal plans ----------------
test('spending tips: none on empty data, bounded and well-formed otherwise', () => {
  const d = freshData();
  assert.deepEqual(spendingTips(d, { today: '2026-12-16' }), []);
  for (let i = 0; i < 12; i++) opCreateTx(expense({ amount: 20000, category: 'Food & dining', scope: 'Personal', date: `2026-12-${String(i + 1).padStart(2, '0')}` }), ctx('me'))(d);
  opCreateTx(expense({ amount: 900000, category: 'Shopping', scope: 'Personal', date: '2026-12-10' }), ctx('me'))(d);
  const tips = spendingTips(d, { today: '2026-12-16', limit: 3 });
  assert.ok(tips.length >= 1 && tips.length <= 3);
  for (const t of tips) { assert.ok(t.title && t.text); assert.ok(['info', 'warn', 'good'].includes(t.tone)); }
});

test('goal plan: monthly amount needed and on-track status', () => {
  const d = freshData();
  // Rs 1,00,000 goal by April 2027, Rs 20,000 already in savings
  opCreateTx({ id: 'tx_sav', kind: 'income', amount: 2000000, date: '2026-12-01', payer: 'me', accountId: 'acc_me_savings', category: 'Salary', scope: 'Personal', note: '' }, ctx('me'))(d);
  const g = { id: 'goal_1', name: 'Emergency fund', owner: 'me', target: 10000000, accountIds: ['acc_me_savings'], targetMonth: '2027-04', deleted: false };
  opUpsertGoal(g, ctx('me'))(d);
  const plan = goalPlan(d.goals[0], d, accountBalances(d), '2026-12-16');
  assert.ok(plan.needPerMonth > 0, 'needs a monthly amount');
  assert.ok(['on-track', 'short'].includes(plan.status));
  assert.ok(Array.isArray(plan.lines) && plan.lines.length > 0);
  for (const c of plan.cuts) assert.notEqual(c.category, 'Rent', 'never suggests cutting essentials');
  const reached = goalPlan({ ...d.goals[0], target: 1000000 }, d, accountBalances(d), '2026-12-16');
  assert.equal(reached.status, 'reached');
});

// ---------------- PDF ----------------
test('monthly PDF is a valid file and spills onto more pages when long', () => {
  const d = freshData();
  for (let i = 0; i < 90; i++) opCreateTx(expense({ amount: 10000 + i, date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`, note: `item ${i}` }), ctx(i % 2 ? 'me' : 'brijesh'))(d);
  // Brijesh's entries must use Brijesh's own account
  d.transactions.forEach((t) => { if (t.payer === 'brijesh') t.accountId = 'acc_br_1'; });
  const bytes = buildMonthlyReport(d, '2026-12', { names: { me: 'Koshika', brijesh: 'Brijesh' }, today: '2026-12-31' });
  const text = new TextDecoder('latin1').decode(bytes);
  assert.ok(text.startsWith('%PDF-'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  const pages = (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
  assert.ok(pages >= 2, `expected several pages, got ${pages}`);
  assert.match(text, /Koshika/);
  assert.equal(reportFileName('2026-12'), 'Money Buddies report 2026-12.pdf');
  const empty = buildMonthlyReport(freshData(), '2026-11', { today: '2026-12-16' });
  assert.ok(new TextDecoder('latin1').decode(empty).startsWith('%PDF-'));
});

test('only one device claims the automatic monthly report', () => {
  const d = freshData();
  const c1 = ctx('me');
  assert.equal(opClaimReport('2026-11', c1)(d).claimed, true);
  assert.equal(opClaimReport('2026-11', c1)(d).claimed, true, 'retry of the same op is fine');
  assert.equal(opClaimReport('2026-11', ctx('brijesh'))(d).claimed, false, 'the other device backs off');
  opSaveReport('2026-11', 'drivefile_1', ctx('me'))(d);
  assert.equal(d.reports[0].status, 'saved');
  assert.equal(opClaimReport('2026-11', { ...ctx('brijesh'), now: '2027-01-01T00:00:00.000Z' })(d).claimed, false, 'never twice once saved');
});

// ---------------- closing the day ----------------
test('closing the day records what was added and survives a merge', () => {
  const d = freshData();
  opCreateTx(expense({ amount: 45000 }), ctx('me'))(d);
  opCreateTx(expense({ amount: 5000 }), ctx('me'))(d);
  const a = clone(d), b = clone(d);
  opCloseDay('me', '2026-12-16', ctx('me'))(a);
  opCloseDay('brijesh', '2026-12-16', { ...ctx('brijesh') })(b);
  const m = merge(a, b);
  assert.ok(isClosed(m, 'me', '2026-12-16') && isClosed(m, 'brijesh', '2026-12-16'));
  const mine = m.closures.find((c) => c.profile === 'me');
  assert.equal(mine.count, 2);
  assert.equal(mine.total, 50000);
  assert.throws(() => opCloseDay('me', '16-12-2026', ctx('me'))(d));
});

test('server accepts a closed day only when it is in the shared file', async () => {
  const d = linked();
  const s = server(d);
  await assert.rejects(s.call('closeDay', 'tok_k', { fileId: FILE, date: '2026-12-16' }), { status: 404 });
  opCloseDay('me', '2026-12-16', ctx('me'))(d);
  assert.deepEqual(await s.call('closeDay', 'tok_k', { fileId: FILE, date: '2026-12-16' }), { ok: true });
  await assert.rejects(s.call('closeDay', 'tok_k', { fileId: FILE, date: 'yesterday' }), { status: 400 });
});

test('9 am: the partner is told when someone did not close yesterday, once', async () => {
  const d = linked();
  const s = server(d);
  await s.call('subscribe', 'tok_k', { fileId: FILE, subscription: s.sub('koshika-phone') });
  await s.call('subscribe', 'tok_b', { fileId: FILE, subscription: s.sub('brijesh-phone') });
  opCloseDay('me', '2026-12-16', ctx('me'))(d);
  await s.call('closeDay', 'tok_k', { fileId: FILE, date: '2026-12-16' });
  const now = new Date('2026-12-17T03:30:00Z'); // 9:00 am in India
  const r = await sendMissedDayAlerts({ store: s.store, sendPush: s.sendPush, sendMail: s.sendMail, now });
  const toK = s.pushes.filter((p) => p.endpoint.endsWith('koshika-phone'));
  const toB = s.pushes.filter((p) => p.endpoint.endsWith('brijesh-phone'));
  assert.equal(toK.length, 1);
  assert.match(toK[0].payload.title, /Brijesh has not closed 16 Dec/);
  assert.equal(toB.length, 1, 'Brijesh gets a nudge too');
  assert.equal(r.emailed, 1);
  assert.equal(s.mails[0].to, 'koshika@example.com');
  const again = await sendMissedDayAlerts({ store: s.store, sendPush: s.sendPush, sendMail: s.sendMail, now });
  assert.equal(again.pushed, 0, 'no repeat the same morning');
});

test('9 am alerts stay quiet until the couple starts closing days, or when switched off', async () => {
  const d = linked();
  const s = server(d);
  await s.call('subscribe', 'tok_k', { fileId: FILE, subscription: s.sub('koshika-phone') });
  const now = new Date('2026-12-17T03:30:00Z');
  assert.equal((await sendMissedDayAlerts({ store: s.store, sendPush: s.sendPush, now })).pushed, 0);
  opCloseDay('me', '2026-12-15', ctx('me'))(d);
  opUpdateSettings({ missedDayAlerts: false }, ctx('me'))(d);
  await s.call('syncSettings', 'tok_k', { fileId: FILE });
  assert.equal((await sendMissedDayAlerts({ store: s.store, sendPush: s.sendPush, now })).pushed, 0);
});

// ---------------- email + nightly ----------------
test('new entry: push and email go to the other person only; email can be switched off', async () => {
  const d = linked();
  const s = server(d);
  const r = opCreateTx(expense({ amount: 45000 }), ctx('me'))(d);
  const res = await s.call('notify', 'tok_k', { fileId: FILE, eventId: r.eventIds[0] });
  assert.equal(res.emailed, 1);
  assert.equal(s.mails[0].to, 'brijesh@example.com');
  assert.match(s.mails[0].subject, /payment/i);
  assert.match(s.mails[0].text, /₹450|Rs/);
  assert.ok(!s.mails[0].html.includes('<script'), 'email html is escaped');
  opUpdateSettings({ emailAlerts: false }, ctx('me'))(d);
  const r2 = opCreateTx(expense({ amount: 1000 }), ctx('me'))(d);
  const res2 = await s.call('notify', 'tok_k', { fileId: FILE, eventId: r2.eventIds[0] });
  assert.equal(res2.emailed, 0);
  assert.equal(s.mails.length, 1);
});

test('9 pm reminder reaches both people once per day', async () => {
  const d = linked();
  opUpdateSettings({ nightlyEmail: true }, ctx('me'))(d);
  const s = server(d);
  await s.call('subscribe', 'tok_k', { fileId: FILE, subscription: s.sub('koshika-phone') });
  await s.call('subscribe', 'tok_b', { fileId: FILE, subscription: s.sub('brijesh-phone') });
  const now = new Date('2026-12-16T15:30:00Z');
  const r = await sendNightlyReminders({ store: s.store, sendPush: s.sendPush, sendMail: s.sendMail, now });
  assert.equal(r.pushed, 2);
  assert.equal(r.emailed, 2);
  assert.equal((await sendNightlyReminders({ store: s.store, sendPush: s.sendPush, sendMail: s.sendMail, now })).pushed, 0);
});

// ---------- budgets, recurring, payment method ----------
import { opSetBudget, opUpsertRecurring, opRecordRecurring, nextDate, opUpdateTx } from '../public/js/core/model.js';
import { budgetStatus, dueRecurring, totalBalance } from '../public/js/core/money.js';

test('budgets: per person, together and everyone, with category limits', () => {
  const d = freshData();
  opSetBudget('me', { total: 2000000, categories: { Groceries: 500000, 'Food & dining': 300000 } }, ctx('me'))(d);
  opSetBudget('brijesh', { total: 1000000, categories: { Groceries: 200000 } }, ctx('brijesh'))(d);
  opCreateTx(expense({ amount: 450000, category: 'Groceries' }), ctx('me'))(d);
  const s = budgetStatus(d, 'me', '2026-12');
  assert.equal(s.total, 2000000);
  assert.equal(s.spent, 450000);
  assert.equal(s.rows[0].category, 'Groceries');
  assert.equal(s.rows[0].pct, 0.9);
  const all = budgetStatus(d, 'all', '2026-12');
  assert.equal(all.total, 3000000);
  assert.equal(all.rows.find((r) => r.category === 'Groceries').limit, 700000);
  assert.throws(() => opSetBudget('stranger', { total: 1 }, ctx('me'))(d));
  assert.throws(() => opSetBudget('me', { total: -5 }, ctx('me'))(d));
});

test('recurring: recording creates one entry and moves the due date', () => {
  const d = freshData();
  opUpsertRecurring({ id: 'rec_rent', name: 'Rent', kind: 'expense', amount: 2200000, payer: 'brijesh', accountId: 'acc_br_1', category: 'Rent', scope: 'Home', every: 'month', nextDue: '2026-12-31' }, ctx('brijesh'))(d);
  assert.equal(dueRecurring(d, '2026-12-28').length, 1);
  assert.equal(dueRecurring(d, '2026-12-01').length, 0);
  const c = ctx('brijesh');
  const r = opRecordRecurring('rec_rent', 'tx_rent_dec', c)(d);
  opRecordRecurring('rec_rent', 'tx_rent_dec', c)(d); // retry is harmless
  assert.equal(d.transactions.filter((t) => t.id === 'tx_rent_dec').length, 1);
  assert.equal(d.transactions[0].date, '2026-12-31');
  assert.equal(d.recurring[0].nextDue, '2027-01-31');
  assert.equal(r.eventIds.length, 1, 'partner is notified like any entry');
  assert.equal(nextDate('2027-01-31', 'month'), '2027-02-28');
  assert.equal(nextDate('2026-12-28', 'week'), '2027-01-04');
  assert.equal(nextDate('2026-02-28', 'year'), '2027-02-28');
  assert.throws(() => opUpsertRecurring({ id: 'x', name: 'Bad', kind: 'expense', amount: 100, payer: 'me', accountId: 'acc_br_1', category: 'Rent', scope: 'Home', every: 'month', nextDue: '2026-12-31' }, ctx('me'))(d), 'cannot use the partner\'s account');
});

test('payment method is kept, and editing an old entry without one is not a change', () => {
  const d = freshData();
  opCreateTx(expense({ id: 'tx_pm', paymentMethod: 'UPI' }), ctx('me'))(d);
  assert.equal(d.transactions[0].paymentMethod, 'UPI');
  opCreateTx(expense({ id: 'tx_old' }), ctx('me'))(d);
  delete d.transactions[1].paymentMethod; // entry saved before this field existed
  const res = opUpdateTx('tx_old', 1, {}, ctx('me'))(d);
  assert.equal(res.unchanged, true);
  assert.equal(totalBalance(d, 'me'), -90000);
});

test('together split: who looks after each category, per month and carried forward', async () => {
  const { assignFor } = await import('../public/js/core/money.js');
  const d = freshData();
  opSetBudget('together', { total: 3000000, categories: { 'Food & dining': 800000, Travel: 600000 }, month: '2026-12', assign: { 'Food & dining': 'brijesh', Travel: 'me', Rent: 'me' } }, ctx('me'))(d);
  assert.deepEqual(assignFor(d, '2026-12').map, { 'Food & dining': 'brijesh', Travel: 'me' }, 'only categories in the split');
  assert.deepEqual(assignFor(d, '2027-02').map, { 'Food & dining': 'brijesh', Travel: 'me' }, 'carries forward');
  assert.deepEqual(assignFor(d, '2026-11').map, {}, 'not before it was set');
  opSetBudget('together', { total: 3000000, categories: { 'Food & dining': 800000, Travel: 600000 }, month: '2027-01', assign: { 'Food & dining': 'me', Travel: 'both' } }, ctx('brijesh'))(d);
  assert.deepEqual(assignFor(d, '2027-01').map, { 'Food & dining': 'me' }, 'swapped next month');
  assert.deepEqual(assignFor(d, '2026-12').map, { 'Food & dining': 'brijesh', Travel: 'me' }, 'December unchanged');
  opSetBudget('together', { total: 2000000, categories: { Travel: 600000 } }, ctx('me'))(d);
  assert.equal(assignFor(d, '2027-01').map['Food & dining'], 'me', 'editing amounts keeps assignments');
  assert.throws(() => opSetBudget('me', { total: 1, month: '2026-12', assign: {} }, ctx('me'))(d));
  assert.throws(() => opSetBudget('together', { total: 1, categories: { Travel: 1 }, month: '2026-12', assign: { Travel: 'stranger' } }, ctx('me'))(d));
});
