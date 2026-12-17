// Apps and shops: recognising Blinkit, Swiggy and others from the note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MERCHANTS, merchantOf, byMerchant } from '../public/js/core/merchants.js';
import { DEFAULT_EXPENSE_CATEGORIES } from '../public/js/core/model.js';

test('every app maps to a category the app already has', () => {
  for (const m of MERCHANTS) assert.ok(DEFAULT_EXPENSE_CATEGORIES.includes(m.category), m.name);
});

test('the note names the app, longest name first', () => {
  assert.equal(merchantOf('Blinkit · milk and eggs').name, 'Blinkit');
  assert.equal(merchantOf('swiggy instamart order').name, 'Swiggy Instamart');
  assert.equal(merchantOf('Swiggy dinner').name, 'Swiggy');
  assert.equal(merchantOf('weekly vegetables'), null);
  assert.equal(merchantOf(''), null);
});

test('spending per app ignores income, deleted entries and unknown notes', () => {
  const rows = byMerchant([
    { kind: 'expense', amount: 50000, note: 'Blinkit' },
    { kind: 'expense', amount: 25000, note: 'Blinkit · fruit' },
    { kind: 'expense', amount: 90000, note: 'Zomato' },
    { kind: 'expense', amount: 10000, note: 'Blinkit', deleted: true },
    { kind: 'income', amount: 10000, note: 'Amazon refund' },
    { kind: 'expense', amount: 5000, note: 'tea' },
  ]);
  assert.deepEqual(rows.map((r) => [r.merchant.name, r.amount, r.count]), [['Zomato', 90000, 1], ['Blinkit', 75000, 2]]);
});
