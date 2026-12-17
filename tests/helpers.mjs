import { emptyData } from '../public/js/core/model.js';
import { SyncEngine, NetworkError, VersionConflict } from '../public/js/core/sync.js';
import { memoryCache } from '../public/js/storage/cache.js';

// In-memory stand-in for the shared Drive file.
export class FakeDrive {
  constructor(data) { this.data = data ? JSON.parse(JSON.stringify(data)) : null; this.version = 1; this.offline = false; this.hooks = {}; this.writes = 0; }
  _net() { if (this.offline) throw new NetworkError(); }
  async meta() { this._net(); return { version: this.version }; }
  async read() { this._net(); return { data: JSON.parse(JSON.stringify(this.data)), version: this.version }; }
  async write(data, { expectedVersion } = {}) {
    this._net();
    if (this.hooks.beforeCheck) await this.hooks.beforeCheck();
    if (expectedVersion !== undefined && expectedVersion !== this.version) throw new VersionConflict();
    // Simulates the tiny gap between Drive's version check and the upload.
    if (this.hooks.afterCheck) { const h = this.hooks.afterCheck; this.hooks.afterCheck = null; await h(); }
    this.data = JSON.parse(JSON.stringify(data));
    this.version += 1;
    this.writes += 1;
    return { version: this.version };
  }
}

let clock = Date.parse('2026-12-16T10:00:00.000Z');
export const tick = () => new Date((clock += 1000)).toISOString();

export function freshData() {
  return emptyData({ now: '2026-12-01T00:00:00.000Z', actor: 'me', epochId: 'ep_test' });
}

export function engineFor(drive, actor, cache = memoryCache()) {
  return new SyncEngine({ adapter: drive, cache, cacheKey: 'data:test', actor, now: tick });
}

let n = 0;
export const ctx = (actor) => ({ actor, now: tick(), opId: `op${++n}_${actor}` });

export const expense = (over = {}) => ({ id: `tx_${++n}`, kind: 'expense', amount: 45000, date: '2026-12-16', payer: 'me', accountId: 'acc_me_main', category: 'Groceries', scope: 'Shared', note: '', ...over });
