import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, opCreateTx, opRecordSettlement, opUpdateProfile } from '../public/js/core/model.js';
import { sharedBalance, accountBalances, summarize } from '../public/js/core/money.js';
import { merge } from '../public/js/core/merge.js';
import { formatEvent } from '../public/js/core/notify.js';

let n = 0;
const ctx = (actor) => ({ actor, now: '2026-12-17T10:00:00Z', opId: 'op' + (++n) });
const tx = (o) => ({ kind: 'expense', category: 'Petrol', scope: 'Shared', date: '2026-12-17', paymentMethod: 'UPI', note: '', ...o });

test('settle: shared costs split half and half, joint account not counted', () => {
  const d = emptyData({ now: '2026-12-01T00:00:00Z', actor: 'me', epochId: 'e1' });
  assert.equal(sharedBalance(d).owes, null);
  opCreateTx(tx({ id: 't1', amount: 60000, payer: 'me', accountId: 'acc_me_main' }), ctx('me'))(d);
  let b = sharedBalance(d);
  assert.deepEqual([b.owes, b.owedTo, b.amount], ['brijesh', 'me', 30000]);
  // Personal entries do not count.
  opCreateTx(tx({ id: 't2', amount: 99900, payer: 'brijesh', accountId: 'acc_br_1', scope: 'Personal' }), ctx('brijesh'))(d);
  assert.equal(sharedBalance(d).amount, 30000);
  // Home costs from the joint Home fund do not count.
  opCreateTx(tx({ id: 't3', amount: 50000, payer: 'brijesh', accountId: 'acc_home', scope: 'Home', category: 'Rent' }), ctx('brijesh'))(d);
  assert.equal(sharedBalance(d).amount, 30000);
  // Brijesh pays Home costs from his own account: 1000 -> Koshika now owes 200.
  opCreateTx(tx({ id: 't4', amount: 100000, payer: 'brijesh', accountId: 'acc_br_1', scope: 'Home', category: 'Groceries' }), ctx('brijesh'))(d);
  b = sharedBalance(d);
  assert.deepEqual([b.owes, b.amount], ['me', 20000]);
});

test('settle: recording a payment clears the balance, tells the other person, and can be removed', () => {
  const d = emptyData({ now: '2026-12-01T00:00:00Z', actor: 'me', epochId: 'e1' });
  opCreateTx(tx({ id: 't1', amount: 60000, payer: 'me', accountId: 'acc_me_main' }), ctx('me'))(d);
  const c = ctx('brijesh');
  const r = opRecordSettlement({ id: 's1', from: 'brijesh', to: 'me', amount: 30000, date: '2026-12-17', method: 'UPI', ref: '412345678901' }, c)(d);
  assert.equal(sharedBalance(d).owes, null);
  const ev = d.events.find((e) => e.id === r.eventIds[0]);
  assert.deepEqual(ev.recipients, ['me']);
  assert.match(formatEvent(ev).body, /Brijesh paid Koshika ₹300/);
  // Same op again does nothing.
  assert.equal(opRecordSettlement({ id: 's1', from: 'brijesh', to: 'me', amount: 30000, date: '2026-12-17' }, c)(d).already, true);
  assert.equal(d.settlements.length, 1);
  // Bad input.
  assert.throws(() => opRecordSettlement({ id: 's2', from: 'me', to: 'me', amount: 100, date: '2026-12-17' }, ctx('me'))(d));
  assert.throws(() => opRecordSettlement({ id: 's2', from: 'me', to: 'brijesh', amount: 0, date: '2026-12-17' }, ctx('me'))(d));
  // Remove, and the merge keeps the removal.
  const before = structuredClone(d);
  opRecordSettlement({ id: 's1', deleted: true }, ctx('me'))(d);
  assert.equal(sharedBalance(d).amount, 30000);
  assert.equal(sharedBalance(merge(before, d)).amount, 30000);
});

test('settle: UPI ID is checked', () => {
  const d = emptyData({ now: '2026-12-01T00:00:00Z', actor: 'me', epochId: 'e1' });
  opUpdateProfile('me', { upi: 'Koshika.T@okhdfcbank' }, ctx('me'))(d);
  assert.equal(d.profiles.me.upi, 'koshika.t@okhdfcbank');
  assert.throws(() => opUpdateProfile('me', { upi: 'not a upi' }, ctx('me'))(d));
});

test('settle: a payment moves both account balances, without counting as spending', () => {
  const d = emptyData({ now: '2026-12-01T00:00:00Z', actor: 'me', epochId: 'e1' });
  opCreateTx(tx({ id: 't1', amount: 100000, payer: 'brijesh', accountId: 'acc_br_1' }), ctx('brijesh'))(d);
  const before = summarize(d);
  const bal = () => ['acc_me_main', 'acc_br_1'].map((id) => accountBalances(d).get(id));
  const pay = { from: 'me', to: 'brijesh', amount: 50000, date: '2026-12-17' };
  // Accounts must belong to the right person, and both are needed.
  assert.throws(() => opRecordSettlement({ id: 's0', ...pay, accountId: 'acc_br_1', toAccountId: 'acc_me_main' }, ctx('me'))(d), /own accounts/);
  assert.throws(() => opRecordSettlement({ id: 's0', ...pay, accountId: 'acc_me_main' }, ctx('me'))(d), /own accounts/);
  opRecordSettlement({ id: 's1', ...pay, accountId: 'acc_me_main', toAccountId: 'acc_br_1' }, ctx('me'))(d);
  assert.deepEqual(bal(), [-50000, -50000]);
  assert.equal(sharedBalance(d).owes, null);
  assert.deepEqual(summarize(d), before);
  opRecordSettlement({ id: 's1', deleted: true }, ctx('me'))(d);
  assert.deepEqual(bal(), [0, -100000]);
  // A record from before this has no accounts and moves nothing.
  opRecordSettlement({ id: 's2', ...pay }, ctx('me'))(d);
  assert.deepEqual(bal(), [0, -100000]);
});
