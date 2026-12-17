// Demo storage: a pretend "shared file" kept in this browser's localStorage.
// Open the app in two tabs (one as Koshika, one as Brijesh) to try sharing and
// notifications without any Google setup. Not shared between devices.

import { NetworkError, VersionConflict } from '../core/sync.js';

const KEY = 'mb-demo-shared-file';

export class DemoAdapter {
  constructor() {
    this.offline = localStorage.getItem('mb-demo-offline') === '1';
    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mb-demo') : null;
  }
  setOffline(v) { this.offline = !!v; localStorage.setItem('mb-demo-offline', v ? '1' : '0'); }
  _load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
  async _net() {
    await new Promise((r) => setTimeout(r, 150));
    if (this.offline) throw new NetworkError('Demo: simulated offline.');
  }
  async meta() { await this._net(); const f = this._load(); return { version: f ? f.version : 0 }; }
  async read() { await this._net(); const f = this._load(); return f ? { data: f.data, version: f.version } : { data: null, version: 0 }; }
  async write(data, { expectedVersion } = {}) {
    await this._net();
    const f = this._load();
    const cur = f ? f.version : 0;
    if (expectedVersion !== undefined && expectedVersion !== cur) throw new VersionConflict();
    const version = cur + 1;
    localStorage.setItem(KEY, JSON.stringify({ data, version }));
    if (this.channel) this.channel.postMessage({ type: 'changed', version });
    return { version };
  }
  async create(data) {
    localStorage.setItem(KEY, JSON.stringify({ data, version: 1 }));
    if (this.channel) this.channel.postMessage({ type: 'changed', version: 1 });
    return { version: 1 };
  }
  onRemoteChange(fn) {
    if (this.channel) this.channel.onmessage = (e) => { if (e.data?.type === 'changed') fn(); };
    window.addEventListener('storage', (e) => { if (e.key === KEY) fn(); });
  }
  static reset() { localStorage.removeItem(KEY); }
  static exists() { return !!localStorage.getItem(KEY); }
}
