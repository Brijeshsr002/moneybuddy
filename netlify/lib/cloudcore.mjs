// Shared data kept in Netlify Blobs, independent of Netlify so it can be unit-tested.
//
// Security model:
// - Every call carries the family passcode ("Authorization: Passcode <code>").
//   The real passcode lives only in the Netlify environment variable
//   FAMILY_PASSCODE. It is compared in constant time.
// - Wrong passcodes are counted per caller; after 10 wrong tries in 15 minutes
//   that caller is refused until the window ends.
// - Saves are conditional: a save only lands if nobody else saved since the
//   version the phone last read (otherwise 409 and the app merges and retries).
// - The first save of each day keeps a copy of the previous data (30 days kept).

import { createHash, timingSafeEqual } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const DATA_KEY = 'shared';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TRIES = 10;
const WINDOW_MS = 15 * 60 * 1000;
const KEEP_BACKUPS = 30;

const digest = (s) => createHash('sha256').update(String(s), 'utf8').digest();

export function isMoneyBuddiesData(d) {
  return !!(d && typeof d === 'object' && d.app === 'money-buddies' && d.profiles && d.profiles.me && d.profiles.brijesh && Array.isArray(d.transactions) && Array.isArray(d.events));
}

// store: { getWithMetadata(key,{type:'json'}), setJSON(key, value, opts) -> {modified, etag}, list({prefix}) -> {blobs:[{key}]}, delete(key) }
export function createCloudCore({ store, passcode, now = () => new Date(), log = () => {} }) {
  const secret = String(passcode || '').trim();

  async function failCount(caller) {
    const bucket = Math.floor(now().getTime() / WINDOW_MS);
    const key = `fail/${createHash('sha256').update(caller || 'unknown').digest('hex').slice(0, 24)}/${bucket}`;
    const cur = await store.getWithMetadata(key, { type: 'json' });
    return { key, count: cur?.data?.count || 0 };
  }

  async function checkKey(authHeader, caller = '') {
    if (!secret) throw new HttpError(503, 'The shared database is not set up yet. Add FAMILY_PASSCODE in Netlify.');
    const { key, count } = await failCount(caller);
    if (count >= MAX_TRIES) throw new HttpError(429, 'Too many wrong passcodes. Wait 15 minutes and try again.');
    const m = /^Passcode\s+(.{1,200})$/.exec(authHeader || '');
    const ok = !!m && timingSafeEqual(digest(m[1].trim()), digest(secret));
    if (!ok) {
      await store.setJSON(key, { count: count + 1 });
      log('wrong passcode', count + 1);
      throw new HttpError(401, m ? 'Wrong family passcode.' : 'Enter the family passcode.');
    }
  }

  async function current() {
    const cur = await store.getWithMetadata(DATA_KEY, { type: 'json' });
    if (!cur) return null;
    return { data: cur.data, etag: cur.etag, version: Number(cur.metadata?.version) || 1 };
  }

  async function backupFirstSaveOfDay(cur) {
    const day = now().toISOString().slice(0, 10);
    await store.setJSON(`backup/${day}`, cur.data, { onlyIfNew: true, metadata: { version: cur.version, at: now().toISOString() } });
    const { blobs } = await store.list({ prefix: 'backup/' });
    const keys = blobs.map((b) => b.key).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_BACKUPS))) await store.delete(k);
  }

  return {
    checkKey,

    async meta() {
      const cur = await store.getWithMetadata(DATA_KEY, { type: 'json' });
      return { version: cur ? Number(cur.metadata?.version) || 1 : 0 };
    },

    async read() {
      const cur = await current();
      return cur ? { data: cur.data, version: cur.version } : { data: null, version: 0 };
    },

    async write({ data, expectedVersion }) {
      if (!isMoneyBuddiesData(data)) throw new HttpError(422, 'That is not Money Buddies data.');
      const cur = await current();
      if (!cur) throw new HttpError(404, 'There is no shared data yet. Create it first.');
      if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== cur.version) throw new HttpError(409, 'The shared data changed while saving.');
      try { await backupFirstSaveOfDay(cur); } catch (e) { log('backup failed', e && e.message); }
      const version = cur.version + 1;
      const r = await store.setJSON(DATA_KEY, data, { onlyIfMatch: cur.etag, metadata: { version, at: now().toISOString() } });
      if (!r || r.modified === false) throw new HttpError(409, 'The shared data changed while saving.');
      return { version };
    },

    async create({ data }) {
      if (!isMoneyBuddiesData(data)) throw new HttpError(422, 'That is not Money Buddies data.');
      const r = await store.setJSON(DATA_KEY, data, { onlyIfNew: true, metadata: { version: 1, at: now().toISOString() } });
      if (!r || r.modified === false) throw new HttpError(409, 'Shared data already exists. Join it instead.');
      return { version: 1 };
    },

    async backups() {
      const { blobs } = await store.list({ prefix: 'backup/' });
      return { backups: blobs.map((b) => b.key.slice('backup/'.length)).filter((d) => DAY.test(d)).sort().reverse() };
    },

    async readBackup({ day }) {
      if (!DAY.test(day || '')) throw new HttpError(400, 'Invalid backup date.');
      const b = await store.getWithMetadata(`backup/${day}`, { type: 'json' });
      if (!b) throw new HttpError(404, 'No backup for that day.');
      return { data: b.data };
    },
  };
}
