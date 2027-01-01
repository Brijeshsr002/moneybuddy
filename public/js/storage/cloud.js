// Shared data in the site's own free database (Upstash Redis), reached
// through /api/data. Unlocked with the family passcode plus the
// person's own PIN, both kept on this device only. The server checks both on
// every call, so a device can only act as the person whose PIN it holds.

import { NetworkError, AuthError, VersionConflict, StorageError } from '../core/sync.js';

const PASS_KEY = 'mb-family-pass';
const WHO_KEY = 'mb-family-who';
const PIN_KEY = 'mb-family-pin';

const b64url = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const authHeader = ({ pass, who, pin, claim }) => 'Family ' + b64url(JSON.stringify({ pass, who, pin, ...(claim ? { claim: true } : {}) }));

export const familyPass = {
  get: () => localStorage.getItem(PASS_KEY) || '',
  who: () => localStorage.getItem(WHO_KEY) || '',
  // Complete only when passcode, person and PIN are all saved on this device.
  ready: () => !!(localStorage.getItem(PASS_KEY) && localStorage.getItem(WHO_KEY) && localStorage.getItem(PIN_KEY)),
  set: ({ pass, who, pin }) => {
    localStorage.setItem(PASS_KEY, String(pass || '').trim());
    localStorage.setItem(WHO_KEY, who);
    localStorage.setItem(PIN_KEY, String(pin || '').trim());
  },
  header: () => authHeader({ pass: localStorage.getItem(PASS_KEY) || '', who: localStorage.getItem(WHO_KEY) || '', pin: localStorage.getItem(PIN_KEY) || '' }),
  // Forget the passcode and PIN; the device stays tied to the same person.
  lock: () => { localStorage.removeItem(PASS_KEY); localStorage.removeItem(PIN_KEY); },
  clear: () => { localStorage.removeItem(PASS_KEY); localStorage.removeItem(WHO_KEY); localStorage.removeItem(PIN_KEY); },
};

async function call(base, path, { method = 'GET', body, creds } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new NetworkError();
  let res;
  try {
    res = await fetch(`${base}/data${path}`, {
      method,
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: creds ? authHeader(creds) : familyPass.header() },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError('Could not reach the server. Check the connection.');
  }
  let j = {};
  try { j = await res.json(); } catch { /* empty */ }
  if (res.status === 401) throw new AuthError(j.error || 'Enter the family passcode and your PIN again.');
  if (res.status === 409) throw new VersionConflict(j.error);
  if (res.status === 429) throw new StorageError(j.error || 'Too many tries. Wait a few minutes.');
  if (res.status === 404 && path === '' && method === 'PUT') throw new StorageError('The shared data is missing on the server.');
  if (!res.ok) throw new StorageError(j.error || `Server error (${res.status}). Try again.`);
  return j;
}

export class CloudAdapter {
  constructor({ base }) { this.base = base; }
  async meta() { const j = await call(this.base, '?meta=1'); return { version: Number(j.version) || 0 }; }
  async read() { const j = await call(this.base, ''); return { data: j.data || null, version: Number(j.version) || 0 }; }
  async write(data, { expectedVersion } = {}) {
    const j = await call(this.base, '', { method: 'PUT', body: { data, expectedVersion } });
    return { version: Number(j.version) };
  }
  async create(data) { const j = await call(this.base, '', { method: 'POST', body: { data } }); return { version: Number(j.version) }; }
  // Daily server backups, newest first, in the same shape as Drive revisions.
  async revisions() {
    const j = await call(this.base, '?backups=1');
    return (j.backups || []).map((day) => ({ id: day, modifiedTime: day + 'T00:00:00Z', label: 'Start of ' + day }));
  }
  async readRevision(day) { return (await call(this.base, `?backup=${encodeURIComponent(day)}`)).data; }

  // Check passcode, person and PIN (setting the PIN the first time) and see
  // whether shared data exists yet: { version }.
  static async check(base, creds) { const j = await call(base, '?meta=1', { creds: { ...creds, claim: true } }); return { version: Number(j.version) || 0 }; }
}
