// Sync engine: keeps the device copy and the shared Drive file in step.
// The Drive file is the shared record. The device cache is only a fast,
// clearly-labelled copy of the last successful sync.

import { merge, covers } from './merge.js';
import { validateData } from './model.js';
import { clone } from './util.js';

export class NetworkError extends Error { constructor(m = 'No internet connection.') { super(m); this.name = 'NetworkError'; } }
export class AuthError extends Error { constructor(m = 'Google sign-in has expired. Sign in again.') { super(m); this.name = 'AuthError'; } }
export class VersionConflict extends Error { constructor(m = 'The shared file changed while saving.') { super(m); this.name = 'VersionConflict'; } }
export class StorageError extends Error { constructor(m) { super(m); this.name = 'StorageError'; } }

const MAX_ATTEMPTS = 6;

export class SyncEngine {
  /**
   * adapter: { read() -> {data, version}, write(data, {expectedVersion}) -> {version}, meta() -> {version} }
   * cache:   { get(key), set(key, value) }
   */
  constructor({ adapter, cache, cacheKey, actor, now = () => new Date().toISOString(), onChange = () => {} }) {
    this.adapter = adapter;
    this.cache = cache;
    this.cacheKey = cacheKey;
    this.actor = actor;
    this.now = now;
    this.onChange = onChange;
    this.data = null;
    this.version = null;
    this.status = { state: 'idle', stale: true, lastSynced: null, error: null, fromCache: false };
    this._chain = Promise.resolve();
  }

  _set(patch) {
    this.status = { ...this.status, ...patch };
    this.onChange(this);
  }

  // Run one sync job at a time so pulls and saves never interleave on a device.
  _serial(fn) {
    const run = this._chain.then(fn, fn);
    this._chain = run.catch(() => {});
    return run;
  }

  async loadCache() {
    const c = await this.cache.get(this.cacheKey);
    if (c && c.data) {
      try {
        validateData(c.data);
        this.data = c.data;
        this.version = c.version ?? null;
        this._set({ state: 'cached', stale: true, lastSynced: c.syncedAt || null, fromCache: true, error: null });
        return true;
      } catch { /* ignore a damaged cache */ }
    }
    return false;
  }

  async _saveCache() {
    const syncedAt = this.now();
    await this.cache.set(this.cacheKey, { data: this.data, version: this.version, syncedAt });
    return syncedAt;
  }

  _fail(err) {
    const offline = err instanceof NetworkError;
    this._set({
      state: offline ? 'offline' : 'error',
      stale: true,
      error: err.message || String(err),
      errorKind: err.name,
    });
  }

  pull() {
    return this._serial(async () => {
      this._set({ state: 'syncing', error: null });
      try {
        const r = await this.adapter.read();
        if (!r || !r.data) throw new StorageError('The shared file is empty. Set it up again from More > Connection.');
        validateData(r.data);
        let latest = r.data, version = r.version;
        // If this device knows something the file lost (a write race), put it back.
        if (this.data && !covers(r.data, this.data)) {
          const repaired = await this._writeMerged(() => ({}), r);
          latest = repaired.data; version = repaired.version;
        }
        this.data = latest;
        this.version = version;
        const at = await this._saveCache();
        this._set({ state: 'synced', stale: false, lastSynced: at, fromCache: false, error: null });
        return this.data;
      } catch (err) {
        this._fail(err);
        throw err;
      }
    });
  }

  // Cheap check used by polling: only pull when the file version moved.
  async checkForChanges() {
    if (this.status.state === 'syncing') return false;
    try {
      const m = await this.adapter.meta();
      if (m.version !== this.version || this.status.stale) { await this.pull(); return true; }
      return false;
    } catch (err) {
      this._fail(err);
      return false;
    }
  }

  /**
   * Apply an operation to the latest shared data and save it.
   * Resolves only after the change is confirmed in the shared file.
   * Throws (and saves nothing) on validation errors, edit conflicts or network failure.
   */
  commit(op) {
    return this._serial(async () => {
      this._set({ state: 'syncing', error: null });
      try {
        const r = await this.adapter.read();
        if (!r || !r.data) throw new StorageError('The shared file is empty.');
        validateData(r.data);
        const res = await this._writeMerged(op, r);
        this.data = res.data;
        this.version = res.version;
        const at = await this._saveCache();
        this._set({ state: 'synced', stale: false, lastSynced: at, fromCache: false, error: null });
        return res.result;
      } catch (err) {
        if (err.name === 'ConflictError' || err.name === 'NotFoundError') {
          // Someone else changed it first: show their newer version on this device.
          try {
            const r2 = await this.adapter.read();
            validateData(r2.data);
            this.data = this.data ? merge(r2.data, this.data) : r2.data;
            this.version = r2.version;
            const at = await this._saveCache();
            this._set({ state: 'synced', stale: false, lastSynced: at, fromCache: false, error: null });
          } catch { this._set({ state: this.status.stale ? 'cached' : 'synced', error: null }); }
        } else if (err.name === 'ValidationError') {
          this._set({ state: this.status.stale ? 'cached' : 'synced', error: null });
        } else {
          this._fail(err);
        }
        throw err;
      }
    });
  }

  async _writeMerged(op, first) {
    let remote = first;
    let known = this.data;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const base = known ? merge(remote.data, known) : clone(remote.data);
      const next = clone(base);
      const result = op(next); // may throw ValidationError / ConflictError
      next.rev = (base.rev || 0) + 1;
      next.updatedAt = this.now();
      next.updatedBy = this.actor;
      try {
        await this.adapter.write(next, { expectedVersion: remote.version });
      } catch (err) {
        if (err instanceof VersionConflict) { remote = await this.adapter.read(); validateData(remote.data); continue; }
        throw err;
      }
      // Confirm the change really landed (another device may have written at the same moment).
      const after = await this.adapter.read();
      validateData(after.data);
      if (covers(after.data, next)) return { data: after.data, version: after.version, result };
      known = next; // our write was overwritten: merge it back in and try again
      remote = after;
    }
    throw new StorageError('Could not save because the shared file kept changing. Try again in a moment.');
  }
}
