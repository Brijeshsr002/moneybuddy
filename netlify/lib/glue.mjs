// Connects pushcore to Netlify: Blobs for storage, web-push for phone alerts,
// nodemailer (SMTP) for email. All secrets come from Netlify environment
// variables, never from the frontend.

import webpush from 'web-push';
import nodemailer from 'nodemailer';
import { getStore } from '@netlify/blobs';
import { createPushCore, sendNightlyReminders, sendMissedDayAlerts, HttpError } from './pushcore.mjs';
import { createCloudCore } from './cloudcore.mjs';

const env = (k) => (process.env[k] || '').trim();

export function pushEnabled() {
  return !!(env('VAPID_PUBLIC_KEY') && env('VAPID_PRIVATE_KEY') && env('VAPID_SUBJECT'));
}

export function emailEnabled() {
  return !!(env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS'));
}

export function cloudEnabled() { return !!env('FAMILY_PASSCODE'); }

// The shared data store (Netlify Blobs). Separate from the push store.
export function cloudCore() {
  return createCloudCore({
    store: getStore({ name: 'money-buddies-data', consistency: 'strong' }),
    passcode: env('FAMILY_PASSCODE'),
    log: (...a) => console.log('[data]', ...a),
  });
}

// Who is calling, for counting wrong passcodes (Netlify sets this header).
export function callerOf(req) {
  return req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for') || 'unknown';
}

function makeStore() {
  const blobs = getStore({ name: 'money-buddies-push', consistency: 'strong' });
  return {
    get: (k) => blobs.get(k, { type: 'json' }),
    set: (k, v) => blobs.setJSON(k, v),
    async claim(k, v) {
      const r = await blobs.setJSON(k, v, { onlyIfNew: true });
      return !!(r && r.modified);
    },
    async list(prefix) {
      const { blobs: items } = await blobs.list({ prefix });
      return items.map((b) => b.key);
    },
  };
}

function makeMailer() {
  if (!emailEnabled()) return null;
  const port = Number(env('SMTP_PORT') || 465);
  const transport = nodemailer.createTransport({
    host: env('SMTP_HOST'), port, secure: port === 465,
    auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') },
  });
  const from = env('MAIL_FROM') || `Money Buddies <${env('SMTP_USER')}>`;
  return ({ to, subject, text, html }) => transport.sendMail({ from, to, subject, text, html });
}

function makeSender() {
  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));
  return (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 86400, urgency: 'high' });
}

function makeCore(caller = '') {
  return createPushCore({
    cloud: cloudEnabled() ? cloudCore() : null,
    caller,
    store: makeStore(),
    sendPush: makeSender(),
    sendMail: makeMailer(),
    appUrl: env('APP_URL') || env('URL'),
    clientId: env('GOOGLE_CLIENT_ID'),
    allowedEmails: env('ALLOWED_EMAILS').split(','),
    log: (...a) => console.log('[push]', ...a),
  });
}

export async function runNightly() {
  if (!pushEnabled()) return { skipped: 'push not configured' };
  return sendNightlyReminders({
    store: makeStore(), sendPush: makeSender(), sendMail: makeMailer(),
    appUrl: env('APP_URL') || env('URL'),
    log: (...a) => console.log('[nightly]', ...a),
  });
}

export async function runMorning() {
  if (!pushEnabled()) return { skipped: 'push not configured' };
  return sendMissedDayAlerts({
    store: makeStore(), sendPush: makeSender(), sendMail: makeMailer(),
    appUrl: env('APP_URL') || env('URL'),
    log: (...a) => console.log('[morning]', ...a),
  });
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export function route(action, methods = ['POST']) {
  return async (req) => {
    if (!methods.includes(req.method)) return json(405, { error: 'Method not allowed.' });
    if (!pushEnabled()) return json(503, { error: 'Push is not configured on the server.' });
    let body = {};
    try { body = req.method === 'GET' ? {} : await req.json(); } catch { return json(400, { error: 'Invalid JSON.' }); }
    try {
      const core = makeCore(callerOf(req));
      const result = await core[action]({ auth: req.headers.get('authorization'), body });
      return json(200, result);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.message });
      console.error('[push] unexpected error', err && err.name);
      return json(500, { error: 'Push service error.' });
    }
  };
}

export { json };
