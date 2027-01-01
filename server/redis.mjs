// Small key-value store on Upstash Redis (free plan, added from the Vercel
// Marketplace), spoken to over HTTPS so no driver is needed. Each key is a
// hash: v = JSON value, m = JSON metadata, e = etag. Conditional saves run as
// one script inside Redis, so two phones saving at once can never both win.

import { randomUUID } from 'node:crypto';

export const SET_SCRIPT = `
if ARGV[4] == 'new' and redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
if ARGV[4] == 'match' and redis.call('HGET', KEYS[1], 'e') ~= ARGV[5] then return 0 end
redis.call('HSET', KEYS[1], 'v', ARGV[1], 'm', ARGV[2], 'e', ARGV[3])
if tonumber(ARGV[6]) > 0 then redis.call('EXPIRE', KEYS[1], ARGV[6]) end
return 1`;

const parse = (s) => (s === null || s === undefined || s === '' ? null : JSON.parse(s));

export function createRedisStore({ url, token, prefix, fetchFn = fetch }) {
  async function cmd(...args) {
    const res = await fetchFn(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args.map(String)) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error) throw new Error(`Redis error ${res.status}`);
    return j.result;
  }
  // Wrong-passcode counters clean themselves up after a day.
  const ttl = (key) => (key.startsWith('fail/') ? 86400 : 0);
  return {
    async getWithMetadata(key) {
      const [v, m, e] = await cmd('HMGET', prefix + key, 'v', 'm', 'e');
      return v === null ? null : { data: parse(v), metadata: parse(m) || {}, etag: e };
    },
    // Only the metadata, so the frequent "anything new?" check stays tiny.
    async getMetadata(key) {
      const [m, e] = await cmd('HMGET', prefix + key, 'm', 'e');
      return e === null ? null : { metadata: parse(m) || {}, etag: e };
    },
    async get(key) { return parse(await cmd('HGET', prefix + key, 'v')); },
    async setJSON(key, value, { onlyIfNew, onlyIfMatch, metadata } = {}) {
      const etag = randomUUID();
      const mode = onlyIfNew ? 'new' : onlyIfMatch ? 'match' : 'any';
      const ok = await cmd('EVAL', SET_SCRIPT, 1, prefix + key, JSON.stringify(value), JSON.stringify(metadata || {}), etag, mode, onlyIfMatch || '', ttl(key));
      return { modified: Number(ok) === 1, etag };
    },
    async list({ prefix: p }) {
      const keys = new Set();
      let cursor = '0';
      do {
        const [next, batch] = await cmd('SCAN', cursor, 'MATCH', (prefix + p).replace(/[\\*?[\]]/g, '\\$&') + '*', 'COUNT', 500);
        batch.forEach((k) => keys.add(k.slice(prefix.length)));
        cursor = String(next);
      } while (cursor !== '0');
      return { blobs: [...keys].map((key) => ({ key })) };
    },
    async delete(key) { await cmd('DEL', prefix + key); },
  };
}
