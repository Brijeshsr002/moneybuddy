// Notification text and unread logic. Used by the app (in-app feed, local
// alerts) and by the push function, so both say exactly the same thing.

import { formatINR, formatDate, formatDateTime } from './util.js';

export function notificationsFor(data, profile) {
  return data.events
    .filter((e) => e.notify && Array.isArray(e.recipients) && e.recipients.includes(profile))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export function unreadFor(data, profile) {
  const read = new Set(data.reads[profile] || []);
  return notificationsFor(data, profile).filter((e) => !read.has(e.id));
}

// Only alert once per event on this device, however often we sync.
export function pickNewAlerts(unread, alertedIds) {
  const seen = alertedIds instanceof Set ? alertedIds : new Set(alertedIds || []);
  const fresh = [];
  const ids = new Set();
  for (const e of unread) {
    if (seen.has(e.id) || ids.has(e.id)) continue;
    ids.add(e.id);
    fresh.push(e);
  }
  return fresh;
}

function what(s) {
  const base = s.category || 'Other';
  return s.note ? `${base} (${s.note})` : base;
}

export function formatEvent(ev, { names = { me: 'Koshika', brijesh: 'Brijesh' }, timeZone = 'Asia/Kolkata' } = {}) {
  const who = names[ev.actor] || ev.actor;
  const s = ev.snapshot || {};
  if (ev.type === 'gift.asked' || ev.type === 'gift.given') {
    const price = s.price ? ` (about ${formatINR(s.price)})` : '';
    return {
      title: ev.type === 'gift.asked' ? 'Gift request' : 'You got a gift',
      body: ev.type === 'gift.asked' ? `${who} would like ${s.name}${price}. Open Gifts to see the link.` : `${who} marked "${s.name}" as given.`,
      url: `/#/gifts?evt=${encodeURIComponent(ev.id)}`,
      tag: ev.id,
    };
  }
  if (ev.type === 'settle.recorded') {
    const from = names[s.from] || s.from, to = names[s.to] || s.to;
    return {
      title: 'Settle-up recorded',
      body: `${who} recorded that ${from} paid ${to} ${formatINR(s.amount)} by ${s.method || 'UPI'} on ${formatDate(s.date)}${s.ref ? ` (ref ${s.ref})` : ''}.`,
      url: `/#/settle?evt=${encodeURIComponent(ev.id)}`,
      tag: ev.id,
    };
  }
  const amt = formatINR(s.amount);
  const payerNote = s.payer && s.payer !== ev.actor ? ` (paid by ${names[s.payer] || s.payer})` : '';
  const when = `${formatDate(s.date)} · added ${formatDateTime(ev.at, timeZone)}`;
  let title, line;
  if (ev.type === 'tx.created') {
    if (s.kind === 'income') { title = 'New income added'; line = `${who} recorded ${amt} income from ${what(s)}`; }
    else if (s.kind === 'transfer') { title = 'New transfer'; line = `${who} recorded a ${amt} transfer`; }
    else { title = 'New payment added'; line = `${who} recorded ${amt} for ${what(s)}`; }
  } else if (ev.type === 'tx.updated') {
    const p = ev.prev || {};
    title = s.kind === 'expense' ? 'Payment updated' : 'Entry updated';
    const change = p.amount !== undefined && p.amount !== s.amount ? ` (was ${formatINR(p.amount)})` : '';
    line = `${who} changed an entry to ${amt} for ${what(s)}${change}`;
  } else if (ev.type === 'tx.deleted') {
    title = s.kind === 'expense' ? 'Payment deleted' : 'Entry deleted';
    line = `${who} deleted ${amt} for ${what(s)}`;
  } else {
    title = 'Money Buddies';
    line = `${who} made a change`;
  }
  const scope = s.kind === 'transfer' ? '' : ` · ${s.scope}`;
  return {
    title,
    body: `${line}${payerNote}${scope} · ${when}`,
    url: `/#/tx/${encodeURIComponent(ev.txId)}?evt=${encodeURIComponent(ev.id)}`,
    tag: ev.id,
  };
}
