import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, validateData, opCreateTx, opSetOpening, opRecordSettlement } from '../public/js/core/model.js';
import { monthMoney, totalBalance } from '../public/js/core/money.js';

let n = 0;
const ctx = (actor = 'me') => ({ actor, now: '2027-01-02T10:00:00Z', opId: 'op' + (++n) });
const fresh = () => emptyData({ now: '2026-12-01T00:00:00Z', actor: 'me', epochId: 'e1' });
const add = (d, amount, date, o = {}) => opCreateTx({ id: 'm' + (++n), kind: 'expense', amount, date, payer: 'me', accountId: 'acc_me_main', category: 'Groceries', scope: 'Personal', note: '', paymentMethod: 'UPI', ...o }, ctx())(d);

test('month: opening, UPI and cash apart, closing carried to the next month', () => {
  const d = fresh();
  add(d, 77700, '2026-12-20'); // before the opening: already inside it
  add(d, 20000, '2027-01-01', { paymentMethod: 'Cash' }); // entered before the opening was set
  assert.equal(monthMoney(d, 'me', '2027-01').set, false);
  opSetOpening('me', '2027-01', { upi: 1000000, cash: 200000 }, ctx())(d);
  add(d, 300000, '2027-01-05');
  add(d, 50000, '2027-01-06', { paymentMethod: 'Cash' });
  add(d, 500000, '2027-01-07', { kind: 'income', category: 'Salary' });
  opCreateTx({ id: 'atm', kind: 'transfer', amount: 100000, date: '2027-01-08', payer: 'me', accountId: 'acc_me_main', toAccountId: 'acc_me_cash', scope: 'Personal', category: 'Transfer', note: '' }, ctx())(d);
  const jan = monthMoney(d, 'me', '2027-01');
  assert.deepEqual(jan.opening, { upi: 1000000, cash: 200000 });
  assert.deepEqual(jan.income, { upi: 500000, cash: 0 });
  assert.deepEqual(jan.spent, { upi: 300000, cash: 70000 });
  assert.deepEqual(jan.moved, { upi: -100000, cash: 100000 });
  assert.deepEqual(jan.closing, { upi: 1100000, cash: 230000 });
  assert.equal(totalBalance(d, 'me'), 1330000); // Home shows the same money
  add(d, 10000, '2027-02-03');
  const feb = monthMoney(d, 'me', '2027-02');
  assert.deepEqual([feb.opening, feb.closing], [{ upi: 1100000, cash: 230000 }, { upi: 1090000, cash: 230000 }]);
  assert.deepEqual(monthMoney(d, 'me', '2027-01').closing, { upi: 1100000, cash: 230000 }); // January stays closed
  // Counted again in February: only February on changes.
  opSetOpening('me', '2027-02', { upi: 1100000, cash: 200000 }, ctx())(d);
  assert.deepEqual(monthMoney(d, 'me', '2027-02').opening, { upi: 1100000, cash: 200000 });
  assert.deepEqual(monthMoney(d, 'me', '2027-02').before, { upi: 1100000, cash: 230000 });
  assert.deepEqual(monthMoney(d, 'me', '2027-01').closing, { upi: 1100000, cash: 230000 });
  assert.equal(d.accounts.filter((a) => a.id === 'acc_me_cash').length, 1);
  assert.deepEqual(monthMoney(validateData(structuredClone(d)), 'me', '2027-02'), monthMoney(d, 'me', '2027-02'));
  assert.equal(monthMoney(d, 'brijesh', '2027-02').set, false);
});

test('month: settle-up in cash moves cash, savings and joint money are kept apart', () => {
  const d = fresh();
  opSetOpening('me', '2027-01', { upi: 100000, cash: 100000 }, ctx())(d);
  opSetOpening('brijesh', '2027-01', { upi: 0, cash: 0 }, ctx('brijesh'))(d);
  opRecordSettlement({ id: 's1', from: 'me', to: 'brijesh', amount: 30000, date: '2027-01-02', method: 'Cash', accountId: 'acc_me_main', toAccountId: 'acc_br_1' }, ctx())(d);
  assert.deepEqual(monthMoney(d, 'me', '2027-01').closing, { upi: 100000, cash: 70000 });
  assert.deepEqual(monthMoney(d, 'brijesh', '2027-01').closing, { upi: 0, cash: 30000 });
  add(d, 5000, '2027-01-03', { accountId: 'acc_home', scope: 'Home' });
  assert.equal(monthMoney(d, 'me', '2027-01').joint, 5000);
  assert.deepEqual(monthMoney(d, 'me', '2027-01').spent, { upi: 0, cash: 0 });
  assert.throws(() => opSetOpening('brijesh', '2027-01', { upi: 1, cash: 1 }, ctx('me'))(d), /only your own/);
  assert.throws(() => opSetOpening('me', '2027-01', { upi: -1, cash: 1 }, ctx())(d), /zero or more/);
});
