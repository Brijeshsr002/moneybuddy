// Google sign-in (Google Identity Services token flow) and the Google Picker.
// No client secret is used or stored. The short-lived access token is kept
// only for this browser session.

import { AuthError } from './core/sync.js';

const SCOPES = 'https://www.googleapis.com/auth/drive.file openid email';
const TOKEN_KEY = 'mb-google-token';

let tokenClient = null;
let token = null;
let expiresAt = 0;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.defer = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load Google sign-in. Check the connection.'));
    document.head.appendChild(s);
  });
}

export function googleConfigured(cfg) {
  return !!(cfg.googleClientId && !cfg.googleClientId.startsWith('PASTE'));
}

export function restoreToken() {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null');
    if (t && t.expiresAt > Date.now() + 60_000) { token = t.token; expiresAt = t.expiresAt; return true; }
  } catch { /* ignore */ }
  return false;
}

export function hasValidToken() {
  return !!token && expiresAt > Date.now() + 60_000;
}

export async function signIn(cfg, { prompt = '' } = {}) {
  await loadScript('https://accounts.google.com/gsi/client');
  return new Promise((resolve, reject) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: cfg.googleClientId,
      scope: SCOPES,
      callback: (resp) => {
        if (resp.error) return reject(new AuthError(`Google sign-in failed: ${resp.error}`));
        token = resp.access_token;
        expiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
        sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt }));
        resolve(token);
      },
      error_callback: (e) => reject(new AuthError(e?.type === 'popup_closed' ? 'Sign-in window was closed.' : 'Google sign-in failed. Allow pop-ups and try again.')),
    });
    tokenClient.requestAccessToken({ prompt });
  });
}

export async function getToken() {
  if (hasValidToken()) return token;
  throw new AuthError();
}

export function signOut() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token, () => {});
  token = null; expiresAt = 0;
  sessionStorage.removeItem(TOKEN_KEY);
}

export async function getEmail() {
  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: `Bearer ${await getToken()}` } });
  if (!res.ok) throw new AuthError('Could not read your Google account email.');
  const j = await res.json();
  return String(j.email || '').toLowerCase();
}

export async function pickSharedFile(cfg) {
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise((resolve) => gapi.load('picker', resolve));
  const tok = await getToken();
  return new Promise((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setMode(google.picker.DocsViewMode.LIST)
      .setQuery('money-buddies-data');
    const picker = new google.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(tok)
      .setDeveloperKey(cfg.googleApiKey)
      .setAppId(cfg.googleProjectNumber)
      .setTitle('Choose money-buddies-data.json')
      .setCallback((d) => {
        if (d.action === google.picker.Action.PICKED) resolve(d.docs[0].id);
        else if (d.action === google.picker.Action.CANCEL) resolve(null);
      })
      .build();
    picker.setVisible(true);
  });
}
