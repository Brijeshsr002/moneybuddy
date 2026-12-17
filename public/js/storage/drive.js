// Google Drive storage for the shared JSON file.
// Uses the drive.file scope: the app can only see files it created, or files
// a person opened with it through the Google Picker.

import { NetworkError, AuthError, VersionConflict, StorageError } from '../core/sync.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const DATA_FILE_NAME = 'money-buddies-data.json';
export const FOLDER_NAME = 'Money Buddies (shared)';

async function call(getToken, url, opts = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new NetworkError();
  const token = await getToken();
  let res;
  try {
    res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  } catch {
    throw new NetworkError('Could not reach Google Drive. Check the connection.');
  }
  if (res.status === 401) throw new AuthError();
  if (res.status === 403) throw new StorageError('Google Drive refused access. Make sure this file is shared with your Google account.');
  if (res.status === 404) throw new StorageError('The shared file was not found. It may have been deleted or not shared with you.');
  if (!res.ok) throw new StorageError(`Google Drive error (${res.status}). Try again.`);
  return res;
}

export class DriveAdapter {
  constructor({ fileId, getToken }) {
    if (!/^[\w-]{10,}$/.test(fileId || '')) throw new StorageError('Invalid Drive file id.');
    this.fileId = fileId;
    this.getToken = getToken;
  }

  async meta() {
    const r = await call(this.getToken, `${API}/files/${this.fileId}?fields=id,version,modifiedTime&supportsAllDrives=true`);
    const j = await r.json();
    return { version: Number(j.version), modifiedTime: j.modifiedTime };
  }

  async read() {
    for (let i = 0; i < 3; i++) {
      const before = await this.meta();
      const r = await call(this.getToken, `${API}/files/${this.fileId}?alt=media&supportsAllDrives=true`, { cache: 'no-store' });
      const text = await r.text();
      const after = await this.meta();
      if (before.version !== after.version) continue; // changed mid-read, read again
      let data = null;
      if (text.trim()) {
        try { data = JSON.parse(text); } catch { throw new StorageError('The shared file is not valid JSON.'); }
      }
      return { data, version: after.version };
    }
    throw new StorageError('The shared file is changing too quickly. Try again.');
  }

  async write(data, { expectedVersion } = {}) {
    if (expectedVersion !== undefined) {
      const m = await this.meta();
      if (m.version !== expectedVersion) throw new VersionConflict();
    }
    const r = await call(this.getToken, `${UPLOAD}/files/${this.fileId}?uploadType=media&fields=version&supportsAllDrives=true`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    const j = await r.json();
    return { version: Number(j.version) };
  }

  async parents() {
    const r = await call(this.getToken, `${API}/files/${this.fileId}?fields=parents,name&supportsAllDrives=true`);
    return (await r.json()).parents || [];
  }

  async revisions() {
    const r = await call(this.getToken, `${API}/files/${this.fileId}/revisions?fields=revisions(id,modifiedTime,lastModifyingUser(displayName))&pageSize=200`);
    const j = await r.json();
    return (j.revisions || []).reverse();
  }

  async readRevision(revId) {
    const r = await call(this.getToken, `${API}/files/${this.fileId}/revisions/${encodeURIComponent(revId)}?alt=media`);
    return JSON.parse(await r.text());
  }

  static async createShared(getToken, data) {
    const fr = await call(getToken, `${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
    });
    const folderId = (await fr.json()).id;
    const boundary = 'mb' + Math.random().toString(36).slice(2);
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name: DATA_FILE_NAME, mimeType: 'application/json', parents: [folderId] }) +
      `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n` +
      JSON.stringify(data) +
      `\r\n--${boundary}--`;
    const r = await call(getToken, `${UPLOAD}/files?uploadType=multipart&fields=id,version`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    const j = await r.json();
    return { fileId: j.id, folderId, version: Number(j.version) };
  }

  // Upload any file (e.g. a PDF report). Tries the shared folder first; if this
  // account's app access does not cover that folder, saves to My Drive instead.
  static async uploadFile(getToken, { name, mimeType, bytes, parents = [] }) {
    const attempt = async (par) => {
      const boundary = 'mb' + Math.random().toString(36).slice(2);
      const meta = JSON.stringify({ name, mimeType, ...(par.length ? { parents: par } : {}) });
      const body = new Blob([
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
        bytes,
        `\r\n--${boundary}--`,
      ]);
      const r = await call(getToken, `${UPLOAD}/files?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true`, {
        method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
      });
      return { ...(await r.json()), inSharedFolder: par.length > 0 };
    };
    if (parents.length) { try { return await attempt(parents); } catch (e) { if (e.name !== 'StorageError') throw e; } }
    return attempt([]);
  }

  static async shareWith(getToken, folderId, email) {
    await call(getToken, `${API}/files/${folderId}/permissions?sendNotificationEmail=true&supportsAllDrives=true`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }),
    });
  }
}
