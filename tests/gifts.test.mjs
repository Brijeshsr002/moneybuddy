// Gifts: asking the partner for something, keeping the purchase a surprise, and alerts.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { opAskGift, opSetGiftStatus, opBuyGift, giftStatusFor, cleanLink, validateData } from '../public/js/core/model.js';
import { merge } from '../public/js/core/merge.js';
import { formatEvent } from '../public/js/core/notify.js';
import { clone } from '../public/js/core/util.js';
import { freshData, ctx } from './helpers.mjs';

const ask = (over = {}) => ({ id: 'gift_1', name: 'Silver jhumka earrings', link: 'https://www.amazon.in/s?k=silver+jhumka+earrings', price: 249900, note: 'Small ones', ...over });

test('asking for a gift validates the input and alerts the partner', () => {
  const d = freshData();
  assert.throws(() => opAskGift(ask({ name: '' }), ctx('me'))(d));
  assert.throws(() => opAskGift(ask({ name: 'x'.repeat(61) }), ctx('me'))(d));
  assert.throws(() => opAskGift(ask({ link: 'javascript:alert(1)' }), ctx('me'))(d), 'only http and https links');
  assert.throws(() => opAskGift(ask({ price: -1 }), ctx('me'))(d));
  assert.throws(() => opAskGift(ask({ note: 'n'.repeat(201) }), ctx('me'))(d));
  assert.equal(cleanLink(''), '');
  assert.equal(cleanLink('ftp://x.y'), null);

  const r = opAskGift(ask(), ctx('me'))(d);
  assert.equal(d.gifts.length, 1);
  assert.equal(d.gifts[0].from, 'me');
  assert.equal(d.gifts[0].to, 'brijesh');
  assert.equal(d.gifts[0].status, 'asked');
  assert.equal(r.eventIds.length, 1);
  const ev = d.events.find((e) => e.id === r.eventIds[0]);
  assert.equal(ev.type, 'gift.asked');
  assert.deepEqual(ev.recipients, ['brijesh']);
  assert.equal(ev.notify, true);

  // Without a link or price is fine too.
  opAskGift({ id: 'gift_2', name: 'Plant', link: null, price: null }, ctx('me'))(d);
  assert.equal(d.gifts[1].link, '');
  assert.equal(d.gifts[1].price, 0);
  assert.doesNotThrow(() => validateData(clone(d)));
});

test('only the asker edits or removes a request, and only while it is asked', () => {
  const d = freshData();
  opAskGift(ask(), ctx('me'))(d);
  assert.throws(() => opAskGift(ask({ name: 'Changed' }), ctx('brijesh'))(d));
  opAskGift(ask({ name: 'Gold jhumka earrings' }), ctx('me'))(d);
  assert.equal(d.gifts[0].name, 'Gold jhumka earrings');
  assert.equal(d.events.length, 1, 'editing does not alert again');
  opSetGiftStatus('gift_1', 'planned', ctx('brijesh'))(d);
  assert.throws(() => opAskGift(ask({ name: 'Too late' }), ctx('me'))(d));
  opAskGift({ ...d.gifts[0], deleted: true }, ctx('me'))(d);
  assert.equal(d.gifts[0].deleted, true);
});

test('planning and buying stay a surprise until the gift is given', () => {
  const d = freshData();
  opAskGift(ask(), ctx('me'))(d);
  assert.throws(() => opSetGiftStatus('gift_1', 'planned', ctx('me'))(d), 'the asker cannot change the status');
  assert.throws(() => opSetGiftStatus('gift_1', 'wrapped', ctx('brijesh'))(d));

  const p = opSetGiftStatus('gift_1', 'planned', ctx('brijesh'))(d);
  assert.equal(p.eventIds.length, 0, 'planning is quiet');
  assert.equal(giftStatusFor(d.gifts[0], 'me'), 'asked');
  assert.equal(giftStatusFor(d.gifts[0], 'brijesh'), 'planned');

  assert.throws(() => opBuyGift('gift_1', 'tx_g', { accountId: 'acc_br_1', amount: 239900, date: '2026-12-16', paymentMethod: 'UPI' }, ctx('me'))(d));
  const c = ctx('brijesh');
  const b = opBuyGift('gift_1', 'tx_g', { accountId: 'acc_br_1', amount: 239900, date: '2026-12-16', paymentMethod: 'UPI' }, c)(d);
  opBuyGift('gift_1', 'tx_g', { accountId: 'acc_br_1', amount: 239900, date: '2026-12-16', paymentMethod: 'UPI' }, c)(d); // retry is harmless
  assert.equal(b.eventIds.length, 0);
  const tx = d.transactions.filter((t) => t.id === 'tx_g');
  assert.equal(tx.length, 1);
  assert.equal(tx[0].category, 'Gifts');
  assert.equal(tx[0].scope, 'Personal');
  assert.equal(tx[0].note, 'Gift', 'the note does not name the item');
  assert.equal(tx[0].payer, 'brijesh');
  const txEvent = d.events.find((e) => e.txId === 'tx_g');
  assert.equal(txEvent.notify, false, 'no alert for the purchase');
  assert.equal(d.gifts[0].status, 'bought');
  assert.equal(giftStatusFor(d.gifts[0], 'me'), 'asked');

  const g = opSetGiftStatus('gift_1', 'given', ctx('brijesh'))(d);
  assert.equal(g.eventIds.length, 1);
  const ev = d.events.find((e) => e.id === g.eventIds[0]);
  assert.equal(ev.type, 'gift.given');
  assert.deepEqual(ev.recipients, ['me']);
  assert.equal(giftStatusFor(d.gifts[0], 'me'), 'given');
});

test('gift alerts read well and open the Gifts page', () => {
  const d = freshData();
  const r = opAskGift(ask(), ctx('me'))(d);
  const f = formatEvent(d.events.find((e) => e.id === r.eventIds[0]));
  assert.equal(f.title, 'Gift request');
  assert.match(f.body, /^Koshika would like Silver jhumka earrings \(about ₹2,499\)/);
  assert.match(f.url, /^\/#\/gifts\?evt=/);
  opSetGiftStatus('gift_1', 'given', ctx('brijesh'))(d);
  const f2 = formatEvent(d.events.at(-1));
  assert.equal(f2.title, 'You got a gift');
  assert.equal(f2.body, 'Brijesh marked "Silver jhumka earrings" as given.');
});

test('gifts merge between two devices by id and version', () => {
  const base = freshData();
  const a = clone(base), b = clone(base);
  opAskGift(ask(), ctx('me'))(a);
  opAskGift(ask({ id: 'gift_b', name: 'Book' }), ctx('brijesh'))(b);
  const m = merge(a, b);
  assert.equal(m.gifts.length, 2);
});
