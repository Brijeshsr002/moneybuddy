// Push notification logic, independent of Netlify so it can be unit-tested.
//
// Security model:
// - Family-passcode mode (Netlify Blobs database): the call carries the
//   passcode, checked by cloudcore; the data is read from the server's own store.
// - Google Drive mode: every call carries the person's Google access token. We check it with
//   Google (and that it was issued to OUR OAuth client), then read the shared
//   Drive file WITH THAT TOKEN. So only people who can open the file can use it.
// - Subscriptions are stored per shared file and per profile.
// - A notification is sent only for an event that is already saved in the
//   shared file, was made by the caller, and is marked to notify.
// - Each event is sent at most once (claim marker), so retries never duplicate.

import { formatEvent } from '../../public/js/core/notify.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const FILE_ID = /^[\w-]{10,200}$/;
const EVENT_ID = /^evt_[\w-]{4,80}$/;

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function buildEmail(n, { toName, appUrl }) {
  const link = appUrl ? `${appUrl.replace(/\/$/, '')}${n.url}` : '';
  return {
    subject: `${n.title}: ${n.body.split(' · ')[0]}`,
    text: `Hi ${toName},\n\n${n.title}\n${n.body}\n${link ? `\nOpen it: ${link}\n` : ''}\nMoney Buddies\n(Turn email alerts off in the app under Settings.)`,
    html: `<div style="font-family:system-ui,Segoe UI,Roboto,sans-serif;max-width:480px;color:#23253a">
      <p>Hi ${escHtml(toName)},</p>
      <div style="background:#f4f4ff;border-radius:14px;padding:16px 18px;margin:14px 0">
        <p style="margin:0 0 6px;font-weight:700;color:#5b5bd6">${escHtml(n.title)}</p>
        <p style="margin:0">${escHtml(n.body)}</p>
      </div>
      ${link ? `<p><a href="${escHtml(link)}" style="display:inline-block;background:#5b5bd6;color:#fff;text-decoration:none;padding:10px 18px;border-radius:12px;font-weight:700">Open in Money Buddies</a></p>` : ''}
      <p style="color:#6b6f86;font-size:12px">Money Buddies. Turn email alerts off in the app under Settings.</p></div>`,
  };
}

export function createPushCore({ fetchFn = fetch, store, sendPush, sendMail = null, appUrl = '', clientId, allowedEmails = [], cloud = null, caller = '', log = () => {} }) {
  const allowed = allowedEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);

  async function verifyCaller(authHeader) {
    const m = /^Bearer\s+([\w.\-~+/]+=*)$/.exec(authHeader || '');
    if (!m) throw new HttpError(401, 'Sign in to Google first.');
    const token = m[1];
    const res = await fetchFn(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
    if (!res.ok) throw new HttpError(401, 'Google sign-in has expired. Sign in again.');
    const info = await res.json();
    if (clientId && info.aud !== clientId && info.azp !== clientId) throw new HttpError(401, 'This sign-in belongs to a different app.');
    const email = String(info.email || '').toLowerCase();
    if (!email || String(info.email_verified) !== 'true') throw new HttpError(401, 'Your Google email could not be verified.');
    if (allowed.length && !allowed.includes(email)) throw new HttpError(403, 'This Google account is not allowed to use this app.');
    return { token, email };
  }

  async function loadShared(token, fileId) {
    if (!FILE_ID.test(fileId || '')) throw new HttpError(400, 'Invalid file id.');
    const res = await fetchFn(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) throw new HttpError(401, 'Google sign-in has expired.');
    if (res.status === 403 || res.status === 404) throw new HttpError(403, 'You do not have access to this shared file.');
    if (!res.ok) throw new HttpError(502, 'Could not read the shared file.');
    let data;
    try { data = await res.json(); } catch { throw new HttpError(422, 'The shared file is not valid JSON.'); }
    if (!data || data.app !== 'money-buddies' || !data.profiles || !Array.isArray(data.events)) throw new HttpError(422, 'Not a Money Buddies file.');
    return data;
  }

  function profileOf(data, email) {
    return ['me', 'brijesh'].find((p) => (data.profiles[p]?.email || '').toLowerCase() === email) || null;
  }

  // Who is calling, the shared data, and the key the alerts are filed under.
  async function who(auth, body) {
    if (cloud && /^Passcode\s/.test(auth || '')) {
      await cloud.checkKey(auth, caller);
      const { data } = await cloud.read();
      if (!data) throw new HttpError(404, 'There is no shared data yet.');
      const profile = body.profile === 'me' || body.profile === 'brijesh' ? body.profile : null;
      if (!profile) throw new HttpError(400, 'Choose Koshika or Brijesh first.');
      return { data, profile, fileId: 'cloud' };
    }
    const { token, email } = await verifyCaller(auth);
    const data = await loadShared(token, body.fileId);
    return { data, profile: profileOf(data, email), fileId: body.fileId };
  }

  const subsKey = (fileId, profile) => `subs/${fileId}/${profile}`;

  // Remember who is in this file and their reminder choices, so the nightly
  // job (which has no Google sign-in) knows whom to remind.
  async function rememberFile(fileId, data) {
    const s = data.settings || {};
    await store.set(`files/${fileId}`, {
      nightlyReminder: s.nightlyReminder !== false,
      nightlyEmail: s.nightlyEmail === true,
      emailAlerts: s.emailAlerts !== false,
      missedDayAlerts: s.missedDayAlerts !== false,
      closingStarted: (data.closures || []).length > 0,
      timeZone: s.timeZone || 'Asia/Kolkata',
      people: {
        me: { name: data.profiles.me?.name || 'Koshika', email: data.profiles.me?.email || '' },
        brijesh: { name: data.profiles.brijesh?.name || 'Brijesh', email: data.profiles.brijesh?.email || '' },
      },
    });
  }

  function cleanSubscription(s) {
    if (!s || typeof s !== 'object') throw new HttpError(400, 'Missing subscription.');
    const { endpoint, keys } = s;
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 1000) throw new HttpError(400, 'Invalid push endpoint.');
    if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') throw new HttpError(400, 'Invalid push keys.');
    return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
  }

  async function deliver(fileId, profile, payload) {
    const list = (await store.get(subsKey(fileId, profile))) || [];
    let sent = 0;
    const keep = [];
    for (const s of list) {
      try {
        await sendPush(s.subscription, JSON.stringify(payload));
        sent++;
        keep.push(s);
      } catch (err) {
        const code = err && (err.statusCode || err.status);
        if (code === 404 || code === 410) continue; // device unsubscribed: drop it
        keep.push(s);
        log('push send failed', code || 'unknown');
      }
    }
    if (keep.length !== list.length) await store.set(subsKey(fileId, profile), keep);
    return { sent, devices: list.length };
  }

  return {
    async subscribe({ auth, body }) {
      const { data, profile, fileId } = await who(auth, body);
      if (!profile) throw new HttpError(403, 'Your Google account is not linked to Me or Brijesh in this file yet.');
      const sub = cleanSubscription(body.subscription);
      const key = subsKey(fileId, profile);
      const list = ((await store.get(key)) || []).filter((s) => s.subscription.endpoint !== sub.endpoint);
      list.push({ subscription: sub, device: String(body.device || '').slice(0, 120), at: new Date().toISOString() });
      await store.set(key, list.slice(-10));
      await rememberFile(fileId, data);
      return { ok: true, profile };
    },

    async unsubscribe({ auth, body }) {
      const { profile, fileId } = await who(auth, body);
      if (!profile) return { ok: true };
      const key = subsKey(fileId, profile);
      const list = ((await store.get(key)) || []).filter((s) => s.subscription.endpoint !== body.endpoint);
      await store.set(key, list);
      return { ok: true };
    },

    async notify({ auth, body }) {
      if (!EVENT_ID.test(body.eventId || '')) throw new HttpError(400, 'Invalid event id.');
      const { data, profile: caller, fileId } = await who(auth, body);
      if (!caller) throw new HttpError(403, 'Your Google account is not linked to a profile in this file.');
      const ev = data.events.find((e) => e.id === body.eventId);
      if (!ev) throw new HttpError(404, 'That entry is not saved in the shared file yet.');
      if (ev.actor !== caller) throw new HttpError(403, 'You can only send alerts for your own entries.');
      await rememberFile(fileId, data);
      if (!ev.notify) return { ok: true, sent: 0, skipped: 'not-notifiable' };
      const claimKey = `sent/${fileId}/${ev.id}`;
      const claimed = await store.claim(claimKey, { at: new Date().toISOString() });
      if (!claimed) return { ok: true, sent: 0, skipped: 'already-sent' };
      const names = { me: data.profiles.me.name || 'Me', brijesh: data.profiles.brijesh.name || 'Brijesh' };
      const n = formatEvent(ev, { names, timeZone: data.settings?.timeZone || 'Asia/Kolkata' });
      let sent = 0, emailed = 0;
      const emailOn = data.settings?.emailAlerts !== false;
      for (const r of ev.recipients || []) {
        if (r !== 'me' && r !== 'brijesh') continue;
        sent += (await deliver(fileId, r, { ...n, type: 'event' })).sent;
        const to = (data.profiles[r]?.email || '').trim();
        if (sendMail && emailOn && to) {
          try {
            await sendMail({ to, ...buildEmail(n, { toName: names[r], appUrl }) });
            emailed++;
          } catch (err) {
            log('email failed', err && err.code ? err.code : 'unknown');
          }
        }
      }
      log('notify', { sent, emailed });
      return { ok: true, sent, emailed };
    },

    // Called after settings change so the nightly job uses the new choices.
    async syncSettings({ auth, body }) {
      const { data, profile, fileId } = await who(auth, body);
      if (!profile) throw new HttpError(403, 'Your Google account is not linked to a profile in this file.');
      await rememberFile(fileId, data);
      return { ok: true };
    },

    // A person tapped "Done for today". Only trusted if the closure is saved in the file.
    async closeDay({ auth, body }) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date || '')) throw new HttpError(400, 'Invalid date.');
      const { data, profile, fileId } = await who(auth, body);
      if (!profile) throw new HttpError(403, 'Your Google account is not linked to a profile in this file.');
      if (!(data.closures || []).some((x) => x.id === `${profile}:${body.date}`)) throw new HttpError(404, 'That day is not closed in the shared file yet.');
      await store.set(`closed/${fileId}/${profile}/${body.date}`, { at: new Date().toISOString() });
      await rememberFile(fileId, data);
      return { ok: true };
    },

    async test({ auth, body }) {
      const { profile, fileId } = await who(auth, body);
      if (!profile) throw new HttpError(403, 'Your Google account is not linked to a profile in this file.');
      const r = await deliver(fileId, profile, { title: 'Money Buddies test', body: 'Push notifications work on this device.', url: '/#/notifications', tag: 'test', type: 'test' });
      return { ok: true, ...r };
    },
  };
}

// Nightly reminder: "add today's expenses". Runs on a schedule with no user
// sign-in, so it only uses what rememberFile() stored.
export async function sendNightlyReminders({ store, sendPush, sendMail = null, appUrl = '', now = new Date(), log = () => {} }) {
  const keys = await store.list('files/');
  let pushed = 0, emailed = 0;
  for (const key of keys) {
    const fileId = key.slice('files/'.length);
    const cfg = await store.get(key);
    if (!cfg || !cfg.nightlyReminder) continue;
    const dayKey = `reminded/${fileId}/${new Intl.DateTimeFormat('en-CA', { timeZone: cfg.timeZone }).format(now)}`;
    if (!(await store.claim(dayKey, { at: now.toISOString() }))) continue; // once per day
    for (const p of ['me', 'brijesh']) {
      const person = cfg.people[p];
      const payload = { title: 'Add today\'s expenses', body: `Hi ${person.name}, take a minute to add what you spent today so the shared record stays complete.`, url: '/#/add?kind=expense', tag: `nightly-${dayKey}`, type: 'reminder' };
      const list = (await store.get(`subs/${fileId}/${p}`)) || [];
      const keep = [];
      for (const s of list) {
        try { await sendPush(s.subscription, JSON.stringify(payload)); pushed++; keep.push(s); }
        catch (err) { const code = err && (err.statusCode || err.status); if (code !== 404 && code !== 410) keep.push(s); }
      }
      if (keep.length !== list.length) await store.set(`subs/${fileId}/${p}`, keep);
      if (sendMail && cfg.nightlyEmail && person.email) {
        try {
          await sendMail({ to: person.email, ...buildEmail({ title: payload.title, body: payload.body, url: payload.url }, { toName: person.name, appUrl }) });
          emailed++;
        } catch (err) { log('reminder email failed', err && err.code ? err.code : 'unknown'); }
      }
    }
  }
  log('nightly', { files: keys.length, pushed, emailed });
  return { pushed, emailed };
}
// Morning check: if someone did not close yesterday, tell their partner
// (and give them a nudge too). Only after the couple has started closing days.
export async function sendMissedDayAlerts({ store, sendPush, sendMail = null, appUrl = '', now = new Date(), log = () => {} }) {
  const keys = await store.list('files/');
  let pushed = 0, emailed = 0;
  for (const key of keys) {
    const fileId = key.slice('files/'.length);
    const cfg = await store.get(key);
    if (!cfg || !cfg.missedDayAlerts || !cfg.closingStarted) continue;
    const todayLocal = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.timeZone }).format(now);
    const y = new Date(todayLocal + 'T00:00:00Z'); y.setUTCDate(y.getUTCDate() - 1);
    const yesterday = y.toISOString().slice(0, 10);
    const label = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(y);
    if (!(await store.claim(`missed-check/${fileId}/${yesterday}`, { at: now.toISOString() }))) continue;
    for (const p of ['me', 'brijesh']) {
      if (await store.get(`closed/${fileId}/${p}/${yesterday}`)) continue;
      const other = p === 'me' ? 'brijesh' : 'me';
      const who = cfg.people[p], partner = cfg.people[other];
      const toPartner = { title: `${who.name} has not closed ${label}`, body: `${who.name} has not confirmed yesterday's expenses (${label}). A gentle reminder might help.`, url: `/#/calendar?day=${yesterday}`, tag: `missed-${fileId}-${p}-${yesterday}`, type: 'missed' };
      const toSelf = { title: `Close ${label}`, body: `You have not added or confirmed yesterday's expenses. Add anything missing and tap Done for the day.`, url: `/#/calendar?day=${yesterday}`, tag: `missed-self-${fileId}-${p}-${yesterday}`, type: 'missed' };
      for (const [prof, payload] of [[other, toPartner], [p, toSelf]]) {
        const list = (await store.get(`subs/${fileId}/${prof}`)) || [];
        for (const s of list) { try { await sendPush(s.subscription, JSON.stringify(payload)); pushed++; } catch { /* dropped on next normal send */ } }
      }
      if (sendMail && cfg.emailAlerts && partner.email) {
        try { await sendMail({ to: partner.email, ...buildEmail(toPartner, { toName: partner.name, appUrl }) }); emailed++; }
        catch (err) { log('missed-day email failed', err && err.code ? err.code : 'unknown'); }
      }
    }
  }
  log('missed-day', { pushed, emailed });
  return { pushed, emailed };
}