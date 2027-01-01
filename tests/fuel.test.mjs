import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, validateData, opCreateTx, opUpdateTx, opDeleteTx, opUpdateSettings } from '../public/js/core/model.js';
import { fuelRows, fuelStats, vehicleDues, fuelMessage, waLink, phoneForWa, vehiclesFor } from '../public/js/core/fuel.js';
import { summarize } from '../public/js/core/money.js';

const now = '2026-12-29T06:00:00.000Z';
let n = 0;
const ctx = () => ({ actor: 'brijesh', now, opId: 'op_' + (++n) });
const fresh = () => emptyData({ now, actor: 'brijesh', epochId: 'ep_1' });
const fill = (d, date, amount, odo, o = {}) => { const id = 'tx_' + (++n); opCreateTx({ id, kind: 'expense', amount, payer: 'brijesh', accountId: 'acc_br_1', scope: 'Personal', category: 'Petrol', date, note: '', fuel: { vehicle: 'activa', odo, rate: 10000, full: true, ...o } }, ctx())(d); return id; };

test('mileage uses full tanks and counts part fills in between', () => {
  const d = fresh();
  fill(d, '2026-12-01', 40000, 1000); fill(d, '2026-12-05', 40000, 1200);
  fill(d, '2026-12-08', 20000, 1250, { full: false }); fill(d, '2026-12-10', 20000, 1400); fill(d, '2026-12-20', 50000, 1550);
  const r = fuelRows(d, 'activa');
  assert.deepEqual(r.map((x) => Math.round(x.kml)), [0, 50, 0, 50, 30]);
  assert.equal(r[4].drop, 40);
  assert.equal(Math.round(fuelStats(d, 'activa', '2026-12').avg * 10), 423);
  assert.equal(summarize(d, { view: 'brijesh', from: '2026-12-01', to: '2026-12-31' }).expense, 170000); // counted once as spending
});

test('a wrong meter reading is refused, other vehicles are separate', () => {
  const d = fresh();
  fill(d, '2026-12-01', 40000, 1000); fill(d, '2026-12-10', 40000, 1200);
  assert.throws(() => fill(d, '2026-12-12', 40000, 1100), /above 1,200 km/);
  assert.throws(() => fill(d, '2026-12-05', 40000, 1300), /below 1,200 km/);
  assert.throws(() => fill(d, '2026-12-12', 40000, 1300, { vehicle: 'plane' }), /Choose a vehicle/);
  fill(d, '2026-12-12', 40000, 50, { vehicle: 'fz' });
});

test('editing and deleting a fill recalculates mileage', () => {
  const d = fresh();
  fill(d, '2026-12-01', 40000, 1000); const id = fill(d, '2026-12-10', 40000, 1200);
  const t = () => d.transactions.find((x) => x.id === id);
  opUpdateTx(id, 1, { amount: 50000 }, ctx())(d);
  assert.equal(fuelRows(d, 'activa')[1].kml, 40);
  opUpdateTx(id, 2, { fuel: { ...t().fuel, odo: 1250 } }, ctx())(d);
  assert.equal(fuelRows(d, 'activa')[1].kml, 50);
  assert.equal(opUpdateTx(id, 3, { fuel: { ...t().fuel } }, ctx())(d).unchanged, true);
  opDeleteTx(id, 3, '', ctx())(d);
  assert.equal(fuelRows(d, 'activa').length, 1);
});

test('old backups open and get the default vehicles', () => {
  const d = fresh(); delete d.settings.vehicles;
  assert.deepEqual(validateData(d).settings.vehicles.map((v) => v.name), ['Activa', 'Singam', 'FZ', 'Car']);
});

test('reminders, vehicle checks and the WhatsApp text', () => {
  const d = fresh();
  const id = fill(d, '2026-12-20', 50000, 11800);
  opUpdateSettings({ vehicles: [{ id: 'activa', name: 'Activa', type: 'scooter', serviceKm: 12000, insurance: '2027-01-08', puc: '2026-12-01' }] }, ctx())(d);
  assert.deepEqual(vehicleDues(d, '2026-12-29', 'brijesh').map((x) => x.text), ['Service in 200 km', 'Insurance ends in 10 days', 'Pollution certificate expired on 1 Dec 2026']);
  assert.deepEqual(vehicleDues(d, '2026-12-29', 'me'), []);
  assert.match(fuelMessage(d, d.transactions.find((t) => t.id === id)), /\*Fuel: Activa\*\n20 Dec 2026\nCost: ₹500 \(5\.00 L at ₹100 a litre\)\nMeter: 11,800 km/);
  assert.equal(phoneForWa('99955 50100'), '919995550100');
  assert.ok(waLink('', 'a b').startsWith('https://wa.me/?text=a%20b'));
});

test('each person has their own vehicles', () => {
  const d = fresh();
  assert.deepEqual(vehiclesFor(d, 'brijesh').map((v) => v.name), ['Activa', 'Singam', 'FZ', 'Car']);
  assert.deepEqual(vehiclesFor(d, 'me'), []);
  opUpdateSettings({ vehicles: [...d.settings.vehicles, { id: 'veh_1', owner: 'me', name: 'Scooty', type: 'scooter' }] }, ctx())(d);
  assert.deepEqual(vehiclesFor(d, 'me').map((v) => v.name), ['Scooty']);
  assert.equal(vehiclesFor(d, 'brijesh').length, 4);
  assert.deepEqual(vehiclesFor(validateData(JSON.parse(JSON.stringify(d))), 'me').map((v) => v.name), ['Scooty']);
  const many = (n, owner) => Array.from({ length: n }, (_, i) => ({ id: owner + i, owner, name: 'V' + i, type: 'car' }));
  opUpdateSettings({ vehicles: [...many(8, 'me'), ...many(8, 'brijesh')] }, ctx())(d);
  assert.throws(() => opUpdateSettings({ vehicles: many(9, 'me') }, ctx())(d), /up to 8/);
  opUpdateSettings({ vehicles: [] }, ctx())(d); // a person may have none
});
