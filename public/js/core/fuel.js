// Fuel and mileage. A fill is a normal expense that also carries
// fuel: { vehicle, odo, rate, full }. Amount and rate are in paise.
// Mileage uses the full-tank method: km between two full tanks divided by all
// litres added after the first one.

import { formatINR, formatDate, isISODate } from './util.js';

export const VEHICLE_TYPES = { scooter: 'Scooter', bike: 'Bike', sport: 'Sports bike', car: 'Car' };
export const DEFAULT_VEHICLES = [
  { id: 'activa', name: 'Activa', type: 'scooter' }, { id: 'singam', name: 'Singam', type: 'bike' },
  { id: 'fz', name: 'FZ', type: 'sport' }, { id: 'car', name: 'Car', type: 'car' },
];
export const MAX_VEHICLES = 8;

export const vehiclesOf = (data) => data.settings.vehicles || DEFAULT_VEHICLES;
// Each vehicle belongs to one person. Vehicles saved before owners existed are Brijesh's.
export const ownerOf = (v) => (v.owner === 'me' ? 'me' : 'brijesh');
export const vehiclesFor = (data, who) => vehiclesOf(data).filter((v) => ownerOf(v) === who);
const byTime = (a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.fuel.odo - b.fuel.odo);
export const fillsOf = (data, vehicle) => data.transactions.filter((t) => !t.deleted && t.fuel && t.fuel.vehicle === vehicle).sort(byTime);
const km = (n) => n.toLocaleString('en-IN', { maximumFractionDigits: 1 });

// Checks one fill and returns the clean copy; problems are added to p.
export function cleanFuel(tx, data, p) {
  const f = tx.fuel;
  if (!vehiclesOf(data).some((v) => v.id === f.vehicle)) p.push('Choose a vehicle.');
  if (!(Number.isFinite(f.odo) && f.odo > 0 && f.odo < 1e7)) p.push('Enter the meter reading in km.');
  if (!Number.isInteger(f.rate) || f.rate <= 0 || f.rate > 100000) p.push('Enter the price per litre, like 101.50.');
  if (!p.length) {
    const others = fillsOf(data, f.vehicle).filter((t) => t.id !== tx.id);
    const prev = others.filter((t) => t.date < tx.date).pop();
    const next = others.find((t) => t.date > tx.date);
    if (prev && f.odo <= prev.fuel.odo) p.push(`The meter must be above ${km(prev.fuel.odo)} km, the reading on ${formatDate(prev.date)}.`);
    else if (next && f.odo >= next.fuel.odo) p.push(`The meter must be below ${km(next.fuel.odo)} km, the reading on ${formatDate(next.date)}.`);
    else if (others.some((t) => t.date === tx.date && t.fuel.odo === f.odo)) p.push('This meter reading is already saved for that day.');
  }
  return { vehicle: f.vehicle, odo: f.odo, rate: f.rate, full: f.full !== false };
}

// Every fill, oldest first, with litres and (for a full tank) km, km/L and cost per km.
export function fuelRows(data, vehicle) {
  let start = null, litres = 0, cost = 0;
  const kml = [];
  return fillsOf(data, vehicle).map((t) => {
    const r = { t, odo: t.fuel.odo, litres: t.amount / t.fuel.rate, full: t.fuel.full, km: 0, kml: 0, perKm: 0, drop: 0 };
    litres += r.litres; cost += t.amount;
    if (r.full) {
      if (start !== null && r.odo > start) {
        r.km = r.odo - start; r.kml = r.km / litres; r.perKm = cost / r.km;
        // Warn at 15% or more under the average of at least two earlier results.
        if (kml.length > 1) { const x = 1 - r.kml / (kml.reduce((a, b) => a + b, 0) / kml.length); if (x >= 0.15) r.drop = Math.round(x * 100); }
        kml.push(r.kml);
      }
      start = r.odo; litres = 0; cost = 0;
    }
    return r;
  });
}

export function fuelStats(data, vehicle, month) {
  const rows = fuelRows(data, vehicle), m = rows.filter((r) => r.kml);
  const dist = m.reduce((s, r) => s + r.km, 0), litres = m.reduce((s, r) => s + r.km / r.kml, 0), cost = m.reduce((s, r) => s + r.perKm * r.km, 0);
  return { rows, last: rows[rows.length - 1] || null, latest: m[m.length - 1] || null, avg: dist ? dist / litres : 0, perKm: dist ? cost / dist : 0,
    month: rows.filter((r) => r.t.date.startsWith(month)).reduce((s, r) => s + r.t.amount, 0) };
}

// Service, insurance and pollution certificate reminders that are due soon.
export function vehicleDues(data, today, who) {
  const out = [];
  for (const v of vehiclesFor(data, who).filter((x) => !x.hidden)) {
    const last = fillsOf(data, v.id).pop()?.fuel.odo;
    if (v.serviceKm && last) { const left = v.serviceKm - last; if (left <= 300) out.push({ v, late: left <= 0, text: left > 0 ? `Service in ${km(left)} km` : left === 0 ? 'Service is due now' : `Service is over by ${km(-left)} km` }); }
    for (const [k, label] of [['insurance', 'Insurance'], ['puc', 'Pollution certificate']]) {
      if (!v[k]) continue;
      const days = Math.round((Date.parse(v[k]) - Date.parse(today)) / 864e5);
      if (days <= 30) out.push({ v, late: days < 0, text: days < 0 ? `${label} expired on ${formatDate(v[k])}` : days === 0 ? `${label} ends today` : `${label} ends in ${days} ${days === 1 ? 'day' : 'days'}` });
    }
  }
  return out;
}

export function cleanVehicles(list, p) {
  const out = [], ids = new Set();
  for (const v of Array.isArray(list) ? list : []) {
    const name = String(v.name || '').trim();
    if (!name || name.length > 20) { p.push('Give each vehicle a name of up to 20 characters.'); continue; }
    if (!/^[\w-]{1,40}$/.test(v.id || '') || ids.has(v.id)) continue;
    ids.add(v.id);
    const c = { id: v.id, owner: ownerOf(v), name, type: VEHICLE_TYPES[v.type] ? v.type : 'bike' };
    if (Number(v.serviceKm) > 0) c.serviceKm = Math.round(Number(v.serviceKm));
    for (const k of ['insurance', 'puc']) if (isISODate(v[k])) c[k] = v[k];
    if (v.hidden) c.hidden = true;
    out.push(c);
  }
  if (['me', 'brijesh'].some((who) => out.filter((v) => v.owner === who).length > MAX_VEHICLES)) p.push(`You can have up to ${MAX_VEHICLES} vehicles.`);
  return out;
}

export function fuelMessage(data, tx) {
  const v = vehiclesOf(data).find((x) => x.id === tx.fuel.vehicle);
  const s = fuelStats(data, tx.fuel.vehicle, tx.date.slice(0, 7)), r = s.rows.find((x) => x.t.id === tx.id);
  if (!r) return '';
  return [`*Fuel: ${v?.name || 'Vehicle'}*`, formatDate(tx.date), `Cost: ${formatINR(tx.amount)} (${r.litres.toFixed(2)} L at ${formatINR(tx.fuel.rate)} a litre)`, `Meter: ${km(r.odo)} km`,
    r.kml ? `Mileage: ${km(r.kml)} km/L over ${km(r.km)} km` : r.full ? 'Mileage: ready after the next full tank' : 'Part fill. Mileage comes with the next full tank.',
    r.kml ? `Running cost: ${formatINR(Math.round(r.perKm))} per km` : '', r.drop ? `Mileage is ${r.drop}% below usual. Check tyre pressure and service.` : '',
    `${v?.name || 'Vehicle'} fuel that month: ${formatINR(s.month)}`].filter(Boolean).join('\n');
}

export function phoneForWa(s) {
  let d = String(s || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10) d = '91' + d;
  return d.length >= 11 && d.length <= 15 ? d : '';
}
// Without a number, WhatsApp lets the person pick the chat.
export const waLink = (number, text) => `https://wa.me/${phoneForWa(number)}?text=${encodeURIComponent(text)}`;
export { km as formatKm };
