// Device cache in IndexedDB, with a localStorage fallback.

const DB = 'money-buddies';
const STORE = 'kv';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function createCache() {
  if (typeof indexedDB === 'undefined') return localStorageCache();
  let dbp = null;
  const db = () => (dbp ||= openDb());
  const tx = async (mode, fn) => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const s = t.objectStore(STORE);
      const req = fn(s);
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
    });
  };
  return {
    async get(key) { try { return await tx('readonly', (s) => s.get(key)); } catch { return localStorageCache().get(key); } },
    async set(key, value) { try { await tx('readwrite', (s) => s.put(value, key)); } catch { await localStorageCache().set(key, value); } },
    async del(key) { try { await tx('readwrite', (s) => s.delete(key)); } catch { /* ignore */ } },
  };
}

function localStorageCache() {
  return {
    async get(key) { try { const v = localStorage.getItem('mb:' + key); return v ? JSON.parse(v) : undefined; } catch { return undefined; } },
    async set(key, value) { try { localStorage.setItem('mb:' + key, JSON.stringify(value)); } catch { /* storage full */ } },
    async del(key) { try { localStorage.removeItem('mb:' + key); } catch { /* ignore */ } },
  };
}

export function memoryCache() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async del(k) { m.delete(k); },
  };
}
