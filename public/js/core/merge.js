// Merge two copies of the shared data without losing anyone's change.
// Records are never removed (deletes are tombstones) and each record carries
// a version, so merging is: keep every record, and for the same id keep the
// higher version. The result does not depend on order, and merging twice
// changes nothing. A restore/import starts a new "epoch": the newer epoch
// replaces older copies wholesale instead of being merged with them.

import { clone } from './util.js';

const COLLECTIONS = ['accounts', 'transactions', 'goals', 'events', 'reports', 'closures', 'budgets', 'recurring', 'gifts', 'settlements'];

function stable(o) {
  return JSON.stringify(o, Object.keys(o).sort());
}

export function pickWinner(a, b) {
  if (!a) return b;
  if (!b) return a;
  if ((a.version || 0) !== (b.version || 0)) return (a.version || 0) > (b.version || 0) ? a : b;
  const ua = a.updatedAt || '', ub = b.updatedAt || '';
  if (ua !== ub) return ua > ub ? a : b;
  return stable(a) >= stable(b) ? a : b;
}

function epochNewer(a, b) {
  if (a.at !== b.at) return a.at > b.at;
  return a.id > b.id;
}

export function merge(a, b) {
  if (!a) return clone(b);
  if (!b) return clone(a);
  if (a.epoch.id !== b.epoch.id) return clone(epochNewer(a.epoch, b.epoch) ? a : b);
  const out = clone(a);
  for (const k of COLLECTIONS) {
    const map = new Map();
    for (const r of a[k] || []) map.set(r.id, r);
    for (const r of b[k] || []) map.set(r.id, pickWinner(map.get(r.id), r));
    out[k] = [...map.values()].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)).map(clone);
  }
  out.profiles = {};
  for (const p of ['me', 'brijesh']) out.profiles[p] = clone(pickWinner(a.profiles[p], b.profiles[p]));
  out.settings = clone(pickWinner(a.settings, b.settings));
  out.reads = {};
  for (const p of ['me', 'brijesh']) out.reads[p] = [...new Set([...(a.reads[p] || []), ...(b.reads[p] || [])])].sort();
  out.rev = Math.max(a.rev || 0, b.rev || 0);
  if ((b.updatedAt || '') > (a.updatedAt || '')) { out.updatedAt = b.updatedAt; out.updatedBy = b.updatedBy; }
  return out;
}

// A compact description of everything a copy "knows".
export function fingerprint(d) {
  if (!d) return '';
  const parts = [`epoch:${d.epoch.id}`];
  for (const k of COLLECTIONS) for (const r of d[k] || []) parts.push(`${k}:${r.id}:${r.version}:${r.updatedAt}`);
  for (const p of ['me', 'brijesh']) parts.push(`profile:${p}:${d.profiles[p].version}:${d.profiles[p].updatedAt}`);
  parts.push(`settings:${d.settings.version}:${d.settings.updatedAt}`);
  for (const p of ['me', 'brijesh']) for (const id of d.reads[p]) parts.push(`read:${p}:${id}`);
  return parts.sort().join('|');
}

// True when `a` already contains everything `b` knows.
export function covers(a, b) {
  if (!b) return true;
  if (!a) return false;
  return fingerprint(merge(a, b)) === fingerprint(a);
}
