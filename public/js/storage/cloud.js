// Shared data in the site's own free database (Netlify Blobs), reached
// through /.netlify/functions/data. Unlocked with the family passcode, which
// is kept on this device only.

import { NetworkError, AuthError, VersionConflict, StorageError } from '../core/sync.js';

const PASS_KEY = 'mb-family-pass';

export const familyPass = {
  get: () => localStorage.getItem(PASS_KEY) || '',
  set: (v) => localStorage.setItem(PASS_KEY, String(v || '').trim()),
  clear: () => localStorage.removeItem(PASS_KEY),
};

async function call(base, path, { method = 'GET', body, pass } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new NetworkError();
  const code = pass ?? familyPass.get();
  let res;
  try {
    res = await fetch(`${base}/data${path}`, {
      method,
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: `Passcode ${code}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError('Could not reach the server. Check the connection.');
  }
  let j = {};
  try { j = await res.json(); } catch { /* empty */ }
  if (res.status === 401) throw new AuthError(j.error || 'Enter the family passcode again.');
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

  // Check a passcode and see whether shared data exists yet: { version }.
  static async check(base, pass) { const j = await call(base, '?meta=1', { pass }); return { version: Number(j.version) || 0 }; }
}
