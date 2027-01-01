// Every server call goes through here: /api/<name>.
//   data            shared data (GET, PUT, POST), needs passcode + PIN
//   push-*          phone alerts
//   cron-*          the two daily jobs, only Vercel may start them

import { timingSafeEqual, createHash } from 'node:crypto';
import { cloudCore, callerOf, json, route, runNightly, runMorning, pushEnabled, emailEnabled, cloudEnabled } from './glue.mjs';
import { HttpError } from './cloudcore.mjs';

async function data(req) {
  try {
    const core = cloudCore();
    await core.checkKey(req.headers.get('authorization'), callerOf(req));
    const q = new URL(req.url, 'http://localhost').searchParams;
    if (req.method === 'GET') {
      if (q.get('meta')) return json(200, await core.meta());
      if (q.get('backups')) return json(200, await core.backups());
      if (q.get('backup')) return json(200, await core.readBackup({ day: q.get('backup') }));
      return json(200, await core.read());
    }
    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'Invalid JSON.' }); }
    if (req.method === 'PUT') return json(200, await core.write(body));
    if (req.method === 'POST') return json(200, await core.create(body));
    return json(405, { error: 'Method not allowed.' });
  } catch (err) {
    if (err instanceof HttpError) return json(err.status, { error: err.message });
    console.error('[data] unexpected error', err && err.message);
    return json(500, { error: 'Database error. Try again.' });
  }
}

const digest = (s) => createHash('sha256').update(String(s)).digest();
function cron(job) {
  return async (req) => {
    const secret = (process.env.CRON_SECRET || '').trim();
    if (!secret || !timingSafeEqual(digest(req.headers.get('authorization') || ''), digest(`Bearer ${secret}`))) return json(401, { error: 'Not allowed.' });
    try { await job(); return json(200, { ok: true }); } catch (e) { console.error('[cron]', e && e.message); return json(500, { error: 'Job failed.' }); }
  };
}

const subscribe = route('subscribe', ['POST']);
const unsubscribe = route('unsubscribe', ['DELETE']);
const ROUTES = {
  data,
  'push-config': async () => json(200, {
    enabled: pushEnabled(), cloud: cloudEnabled(), email: pushEnabled() && emailEnabled(),
    vapidPublicKey: pushEnabled() ? process.env.VAPID_PUBLIC_KEY.trim() : null,
  }),
  'push-notify': route('notify'),
  'push-test': route('test'),
  'push-sync': route('syncSettings'),
  'push-close-day': route('closeDay'),
  'push-subscribe': (req) => (req.method === 'DELETE' ? unsubscribe(req) : subscribe(req)),
  'cron-nightly': cron(runNightly),
  'cron-morning': cron(runMorning),
};

export async function handle(req) {
  const u = new URL(req.url, 'http://localhost');
  const name = u.searchParams.get('fn') || u.pathname.split('/').filter(Boolean).pop();
  return Object.hasOwn(ROUTES, name) ? ROUTES[name](req) : json(404, { error: 'Not found.' });
}
