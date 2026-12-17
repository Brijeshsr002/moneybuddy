// Browser push notifications (Web Push). Needs the small backend in
// netlify/functions. Without it, the app falls back to in-app alerts.

const ASKED_KEY = 'mb-push-asked';

export function pushSupport(env = globalThis) {
  const supported = !!(env.navigator && 'serviceWorker' in env.navigator && 'PushManager' in env && 'Notification' in env);
  const permission = 'Notification' in env ? env.Notification.permission : 'unsupported';
  const ua = env.navigator?.userAgent || '';
  const ios = /iPhone|iPad|iPod/.test(ua);
  const standalone = env.matchMedia?.('(display-mode: standalone)').matches || env.navigator?.standalone === true;
  return { supported, permission, ios, standalone, needsInstall: ios && !standalone };
}

// Decide what to do without ever re-prompting after a denial.
export function permissionPlan(support, { askedBefore = false } = {}) {
  if (!support.supported) return { mode: 'in-app', prompt: false, reason: support.needsInstall ? 'install-first' : 'unsupported' };
  if (support.permission === 'denied') return { mode: 'in-app', prompt: false, reason: 'denied' };
  if (support.permission === 'granted') return { mode: 'push', prompt: false, reason: 'granted' };
  return { mode: 'in-app', prompt: !askedBefore, reason: 'not-asked' };
}

export function askedBefore() { return localStorage.getItem(ASKED_KEY) === '1'; }
export function markAsked() { localStorage.setItem(ASKED_KEY, '1'); }

function b64ToUint8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// In family-passcode mode the 'token' is the full header value ('Passcode …') and
// the server also needs to know which of you is calling.
let identity = {};
export function setIdentity(v) { identity = v || {}; }

async function api(cfg, path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${cfg.pushApiBase}/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: /^Passcode\s/.test(token) ? token : `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify({ ...body, ...identity }) : undefined,
  });
  let j = {};
  try { j = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new Error(j.error || `Push service error (${res.status}).`);
  return j;
}

export async function backendAvailable(cfg) {
  if (!cfg.pushApiBase) return false;
  try { const j = await api(cfg, 'push-config'); return !!j.enabled; } catch { return false; }
}

export async function enablePush(cfg, token, fileId) {
  const support = pushSupport();
  if (!support.supported) return { ok: false, reason: support.needsInstall ? 'install-first' : 'unsupported' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  markAsked();
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') return { ok: false, reason: perm === 'denied' ? 'denied' : 'dismissed' };
  if (!cfg.pushApiBase || !token) return { ok: true, local: true };
  const conf = await api(cfg, 'push-config');
  if (!conf.enabled) return { ok: true, local: true };
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(conf.vapidPublicKey) });
  await api(cfg, 'push-subscribe', { method: 'POST', token, body: { fileId, subscription: sub.toJSON(), device: navigator.userAgent.slice(0, 120) } });
  return { ok: true, local: false };
}

export async function disablePush(cfg, token, fileId) {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    if (cfg.pushApiBase && token) { try { await api(cfg, 'push-subscribe', { method: 'DELETE', token, body: { fileId, endpoint: sub.endpoint } }); } catch { /* ignore */ } }
    await sub.unsubscribe();
  }
}

export async function isSubscribed() {
  if (!pushSupport().supported) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  return !!(reg && (await reg.pushManager.getSubscription()));
}

export async function sendTestPush(cfg, token, fileId) {
  return api(cfg, 'push-test', { method: 'POST', token, body: { fileId } });
}

// Ask the backend to alert the other person about saved events.
export async function notifyOther(cfg, token, fileId, eventIds) {
  const results = [];
  for (const eventId of eventIds) {
    results.push(await api(cfg, 'push-notify', { method: 'POST', token, body: { fileId, eventId } }));
  }
  return results;
}

export async function showLocal(title, options) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (reg) { await reg.showNotification(title, { icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', ...options }); return true; }
  return false;
}

// What the server can do: push alerts and/or email.
export async function backendInfo(cfg) {
  if (!cfg.pushApiBase) return { enabled: false, email: false, cloud: false };
  try { const j = await api(cfg, 'push-config'); return { enabled: !!j.enabled, email: !!j.email, cloud: !!j.cloud }; } catch { return { enabled: false, email: false, cloud: false }; }
}

// Tell the server a day was closed (it checks the shared file itself).
export async function closeDayRemote(cfg, token, fileId, date) {
  return api(cfg, 'push-close-day', { method: 'POST', token, body: { fileId, date } });
}

// Refresh the server's copy of reminder settings.
export async function syncSettings(cfg, token, fileId) {
  return api(cfg, 'push-sync', { method: 'POST', token, body: { fileId } });
}
