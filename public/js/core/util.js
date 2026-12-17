// Small helpers shared by the app, the tests and the push functions.

export function uid(prefix = 'id') {
  const c = globalThis.crypto;
  const raw = c && c.randomUUID ? c.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}_${raw.slice(0, 20)}`;
}

export function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Amounts are stored as whole paise (integers) so sums never drift.
export function parseAmount(input) {
  const s = String(input ?? '').trim().replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const paise = Number(i) * 100 + Number((f + '00').slice(0, 2));
  return paise > 0 ? paise : null;
}

export function amountToInput(paise) {
  if (!Number.isInteger(paise)) return '';
  const r = paise % 100;
  return r ? `${Math.floor(paise / 100)}.${String(r).padStart(2, '0')}` : String(paise / 100);
}

export function formatINR(paise) {
  const n = Number(paise) || 0;
  const frac = Math.abs(n) % 100 !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR',
    minimumFractionDigits: frac ? 2 : 0, maximumFractionDigits: 2,
  }).format(n / 100);
}

export function isISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function todayISO(timeZone = 'Asia/Kolkata', now = new Date()) {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function formatDate(iso, timeZone = 'Asia/Kolkata') {
  if (!iso) return '';
  const d = iso.length === 10 ? new Date(iso + 'T12:00:00Z') : new Date(iso);
  return new Intl.DateTimeFormat('en-IN', { timeZone: iso.length === 10 ? 'UTC' : timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

export function formatDateTime(iso, timeZone = 'Asia/Kolkata') {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

export class ValidationError extends Error {
  constructor(problems) {
    super(Array.isArray(problems) ? problems.join(' ') : String(problems));
    this.name = 'ValidationError';
    this.problems = Array.isArray(problems) ? problems : [String(problems)];
  }
}

export class ConflictError extends Error {
  constructor(msg) { super(msg); this.name = 'ConflictError'; }
}

export class NotFoundError extends Error {
  constructor(msg) { super(msg); this.name = 'NotFoundError'; }
}
