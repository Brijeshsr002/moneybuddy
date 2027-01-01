// Money Buddies - main app (views, routing, sync wiring).

import { escapeHtml as h, uid, clone, parseAmount, amountToInput, formatINR, formatDate, formatDateTime, todayISO, ValidationError } from './core/util.js';
import { emptyData, validateData, otherOf, SCOPES, OWNERS, ACCOUNT_TYPES, PAYMENT_METHODS, payAccount, opSetOpening, REPEATS, opCreateTx, opUpdateTx, opDeleteTx, opMarkRead, opUpsertAccount, opUpsertGoal, opUpdateSettings, opUpdateProfile, opClaimReport, opSaveReport, opCloseDay, isClosed, closureId, opSetBudget, opUpsertRecurring, opRecordRecurring, opAskGift, opSetGiftStatus, opBuyGift, giftStatusFor, opRecordSettlement, UPI_RE } from './core/model.js';
import { buildMonthlyReport, reportFileName } from './core/report.js';
import { SyncEngine, AuthError } from './core/sync.js';
import { summarize, byCategory, byScope, series, periodOf, periodRange, periodLabel, previousPeriod, accountBalances, monthMoney, goalProgress, activeTx, viewFilter, inRange, dailyTotals, monthGrid, budgetFor, totalBalance, dueRecurring, assignFor, togetherSpentBy, sharedBalance } from './core/money.js';
import { notificationsFor, unreadFor, pickNewAlerts, formatEvent } from './core/notify.js';
import { spendingTips, goalPlan } from './core/insights.js';
import { VEHICLE_TYPES, MAX_VEHICLES, vehiclesOf, vehiclesFor, ownerOf, fillsOf, fuelRows, fuelStats, vehicleDues, fuelMessage, phoneForWa, waLink, formatKm } from './core/fuel.js';
import { createCache } from './storage/cache.js';
import { DemoAdapter } from './storage/demo.js';
import { DriveAdapter } from './storage/drive.js';
import { CloudAdapter, familyPass } from './storage/cloud.js';

// Family-passcode mode keeps the shared data in this site's free database (Upstash Redis).
const API_BASE = () => cfg.pushApiBase || '/api';
const serverMode = () => prefs.mode === 'drive' || prefs.mode === 'cloud';
async function pushToken() {
  if (prefs.mode === 'cloud') return familyPass.header();
  return auth.getToken();
}
const pushFile = () => (prefs.mode === 'cloud' ? 'cloud' : prefs.fileId);
const signInLabel = () => (prefs.mode === 'cloud' ? 'Enter the family passcode' : 'Sign in to Google');
import * as auth from './auth.js';
import * as push from './push.js';
import { MERCHANTS, merchantOf, byMerchant } from './core/merchants.js';
import { vehiclePic, catPic, mascot, icon, money, kindIcon, progressBar, barChart, trendChart, donut, simpleBars, CAT_COLORS, logo, setNames, shortINR, initChartTips } from './ui.js';

const cfg = Object.assign({ googleClientId: '', googleApiKey: '', googleProjectNumber: '', pushApiBase: '', pollSeconds: 30 }, window.MB_CONFIG || {});
const cache = createCache();
const $ = (sel, root = document) => root.querySelector(sel);

// ---------------- device preferences ----------------
const PREFS_KEY = 'mb-prefs';
function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; } }
function savePrefs() { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); }
const prefs = loadPrefs();

// Look: colour palette, light/dark, and the collapsed sidebar are saved per device.
// App version, shown once at the bottom of Settings. Bump it (and VERSION in sw.js) on each release.
const APP_VERSION = '7.5.0';
// Light mode is clean white with blue, dark mode is black and gold. Follows the device unless you pick one in Settings.
if (prefs.look !== 7) { prefs.look = 7; prefs.theme = 'system'; delete prefs.palette; savePrefs(); }
const isDark = () => document.documentElement.dataset.theme === 'dark';
function applyLook() {
  const dark = prefs.theme === 'dark' || (prefs.theme !== 'light' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.body.classList.toggle('sb-mini', !!prefs.sbMini);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = dark ? '#0b0b0d' : '#ffffff';
}
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  const was = isDark();
  applyLook();
  // Only Home and the header differ in words, so a half-filled form is never redrawn.
  if (was !== isDark() && state.engine) { renderChrome(); if (document.body.dataset.page === 'dashboard') renderPage(true); }
});
applyLook();
initChartTips();

// In demo mode each browser tab plays one person, so keep it per tab.
function demoProfile() {
  const q = new URLSearchParams(location.search).get('as');
  if (q === 'me' || q === 'brijesh') sessionStorage.setItem('mb-demo-as', q);
  return sessionStorage.getItem('mb-demo-as') || prefs.profile || 'me';
}

const state = {
  engine: null,
  adapter: null,
  cacheKey: null,
  profile: null,
  needsAuth: false,
  alerted: new Set(),
  alertsPrimed: false,
  pushBackend: null,
  pushEmail: false,
  reportBusy: false,
  installPrompt: null,
  lastPageKey: '',
  busy: false,
};

const data = () => state.engine?.data || null;
const names = () => ({ me: data()?.profiles.me.name || 'Koshika', brijesh: data()?.profiles.brijesh.name || 'Brijesh' });
const tz = () => data()?.settings.timeZone || 'Asia/Kolkata';
const today = () => todayISO(tz());
const ctx = () => ({ actor: state.profile, now: new Date().toISOString(), opId: uid('op') });

// ---------------- routing ----------------
function parseRoute() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'dashboard', id: parts[1] ? decodeURIComponent(parts[1]) : null, q: new URLSearchParams(qs || '') };
}
const go = (hash) => { if (location.hash === hash) renderPage(true); else location.hash = hash; };
const FORM_ROUTES = new Set(['add', 'edit', 'account', 'goal', 'settings', 'setup', 'data', 'whoami', 'budget', 'rec', 'gift', 'giftbuy', 'settle', 'fuel', 'vehicles', 'month']);

// ---------------- toasts ----------------
function toast(msg, { kind = 'info', href = null, timeout = 4500 } = {}) {
  const box = $('#toasts');
  const el = document.createElement(href ? 'a' : 'div');
  el.className = `toast ${kind}`;
  if (href) el.href = href;
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => el.classList.add('out'), timeout);
  setTimeout(() => el.remove(), timeout + 400);
}

// ---------------- engine setup ----------------
async function startEngine() {
  state.needsAuth = false;
  if (prefs.mode === 'demo') {
    state.profile = demoProfile();
    const adapter = new DemoAdapter();
    if (!DemoAdapter.exists()) await adapter.create(emptyData({ now: new Date().toISOString(), actor: state.profile, epochId: uid('ep') }));
    adapter.onRemoteChange(() => refresh({ quiet: true }));
    state.adapter = adapter;
    state.cacheKey = 'demo:' + state.profile;
  } else if (prefs.mode === 'drive' && prefs.fileId) {
    state.profile = prefs.profile || null;
    state.adapter = new DriveAdapter({ fileId: prefs.fileId, getToken: auth.getToken });
    state.cacheKey = 'drive:' + prefs.fileId;
    auth.restoreToken();
  } else if (prefs.mode === 'cloud') {
    state.profile = prefs.profile || null;
    state.adapter = new CloudAdapter({ base: API_BASE() });
    state.cacheKey = 'cloud';
  } else {
    state.engine = null;
    return;
  }
  state.engine = new SyncEngine({ adapter: state.adapter, cache, cacheKey: 'data:' + state.cacheKey, actor: state.profile || 'me', onChange: onEngineChange });
  const savedAlerts = await cache.get('alerted:' + state.cacheKey);
  state.alerted = new Set(savedAlerts || []);
  state.alertsPrimed = !!savedAlerts;
  await state.engine.loadCache();
  renderAll();
  if ((prefs.mode === 'drive' && !auth.hasValidToken()) || (prefs.mode === 'cloud' && !familyPass.ready())) {
    state.needsAuth = true;
    renderAll();
    return;
  }
  await refresh({ quiet: true });
}

function onEngineChange() {
  renderChrome();
  const r = parseRoute();
  const key = pageKey(r);
  if (!FORM_ROUTES.has(r.name) && key !== state.lastPageKey) renderPage();
}

function pageKey(r) {
  const d = data();
  return `${location.hash}|${d ? d.rev + ':' + d.updatedAt : 'none'}|${state.profile}|${state.engine?.status.stale}`;
}

async function refresh({ quiet = false } = {}) {
  if (!state.engine) return;
  if (state.needsAuth) { if (!quiet) toast(signInLabel() + ' first.', { kind: 'warn' }); return; }
  try {
    await state.engine.pull();
    await resolveProfile();
    await handleAlerts();
    await snapshotBackup();
    autoMonthlyReport();
    if (!quiet) toast('Up to date.', { kind: 'ok', timeout: 1800 });
  } catch (err) {
    if (err instanceof AuthError || err.name === 'AuthError') { state.needsAuth = true; renderAll(); }
    if (!quiet || err.name !== 'NetworkError') toast(err.message, { kind: 'error' });
  }
}

async function resolveProfile() {
  const d = data();
  if (!d) return;
  if (prefs.mode === 'demo') { state.engine.actor = state.profile; return; }
  if (prefs.mode === 'cloud') {
    // In cloud mode the device belongs to the person whose PIN it holds.
    const who = familyPass.who();
    if (who && state.profile !== who) { state.profile = who; prefs.profile = who; savePrefs(); }
    if (!state.profile) { state.needsAuth = true; if (parseRoute().name !== 'setup') go('#/setup'); }
    state.engine.actor = state.profile || 'me';
    renderChrome();
    return;
  }
  let email = sessionStorage.getItem('mb-email');
  if (!email) { try { email = await auth.getEmail(); sessionStorage.setItem('mb-email', email); } catch { return; } }
  const match = ['me', 'brijesh'].find((p) => d.profiles[p].email && d.profiles[p].email === email);
  if (match) {
    if (state.profile !== match) { state.profile = match; prefs.profile = match; savePrefs(); }
  } else if (!state.profile || d.profiles[state.profile].email) {
    state.profile = null;
    if (parseRoute().name !== 'whoami') go('#/whoami');
  }
  state.engine.actor = state.profile || 'me';
  renderChrome();
}

// ---------------- alerts (in-app + local system notification) ----------------
async function handleAlerts() {
  const d = data();
  if (!d || !state.profile) return;
  const unread = unreadFor(d, state.profile);
  const fresh = pickNewAlerts(unread, state.alerted);
  if (!state.alertsPrimed) {
    // First run on this device: don't flood with old alerts. The badge still shows them.
    fresh.forEach((e) => state.alerted.add(e.id));
    state.alertsPrimed = true;
  } else {
    for (const e of fresh.slice(0, 5)) {
      const n = formatEvent(e, { names: names(), timeZone: tz() });
      toast(`${n.title}: ${n.body}`, { kind: 'note', href: '#' + n.url.replace(/^\/#/, ''), timeout: 8000 });
      if (document.visibilityState === 'hidden') {
        await push.showLocal(n.title, { body: n.body, tag: n.tag, data: { url: n.url } });
      }
      state.alerted.add(e.id);
    }
    fresh.slice(5).forEach((e) => state.alerted.add(e.id));
  }
  await cache.set('alerted:' + state.cacheKey, [...state.alerted].slice(-1000));
  renderChrome();
}

async function snapshotBackup() {
  const d = data();
  if (!d) return;
  const key = 'backups:' + state.cacheKey;
  const list = (await cache.get(key)) || [];
  if (list.length && list[0].rev === d.rev && list[0].epoch === d.epoch.id) return;
  list.unshift({ at: new Date().toISOString(), rev: d.rev, epoch: d.epoch.id, data: d });
  await cache.set(key, list.slice(0, 20));
}

// ---------------- saving ----------------
async function save(op, { ok, after } = {}) {
  if (!state.engine || !data()) { toast('Shared data is not loaded yet.', { kind: 'error' }); return null; }
  if (!state.profile) { go('#/whoami'); return null; }
  if (state.needsAuth) { toast(signInLabel() + ' to save. Nothing was saved.', { kind: 'error' }); return null; }
  if (state.busy) return null;
  state.busy = true;
  renderChrome();
  try {
    const result = await state.engine.commit(op);
    if (ok) toast(ok, { kind: 'ok' });
    await snapshotBackup();
    if (result && result.eventIds && result.eventIds.length && !result.already) sendPush(result.eventIds);
    if (after) after(result);
    return result;
  } catch (err) {
    if (err.name === 'AuthError') { state.needsAuth = true; }
    const msg = err instanceof ValidationError ? err.problems.join(' ') : err.message;
    toast(`Not saved. ${msg}`, { kind: 'error', timeout: 7000 });
    return null;
  } finally {
    state.busy = false;
    renderChrome();
    // Never re-draw an open form: a failed save must keep what the person typed.
    if (!FORM_ROUTES.has(parseRoute().name)) renderPage(true);
  }
}

async function sendPush(eventIds) {
  const d = data();
  const toSend = eventIds.filter((id) => d.events.find((e) => e.id === id)?.notify);
  if (!toSend.length || !serverMode() || !cfg.pushApiBase || !state.pushBackend) return;
  try {
    await push.notifyOther(cfg, await pushToken(), pushFile(), toSend);
  } catch (err) {
    toast(`Saved. Push alert could not be sent (${err.message}). ${names()[otherOf(state.profile)]} will still see it in the app.`, { kind: 'warn', timeout: 7000 });
  }
}

// ---------------- chrome: header, nav, banners ----------------
function syncLabel() {
  const s = state.engine?.status;
  if (!s) return { text: 'Not connected', cls: 'muted' };
  const t = s.lastSynced ? formatDateTime(s.lastSynced, tz()) : 'never';
  if (state.needsAuth) return { text: `Saved copy · ${t}`, cls: 'warn' };
  switch (s.state) {
    case 'syncing': return { text: 'Syncing…', cls: 'busy' };
    case 'synced': return { text: `Synced · ${t}`, cls: 'ok' };
    case 'offline': return { text: `Offline · saved copy ${t}`, cls: 'warn' };
    case 'error': return { text: 'Sync error', cls: 'error' };
    case 'cached': return { text: `Saved copy · ${t}`, cls: 'warn' };
    default: return { text: 'Loading…', cls: 'busy' };
  }
}

function greeting() {
  const hr = hourNow();
  return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
}
function longDate() {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: tz() }).format(new Date());
}
function pendingGifts() {
  const d = data();
  return d && state.profile ? (d.gifts || []).filter((g) => !g.deleted && g.to === state.profile && g.status === 'asked').length : 0;
}

// Pages opened from the round buttons on Home, and pages opened from More.
const HOME_ROUTES = new Set(['calendar', 'analytics', 'reports', 'budgets', 'budget', 'settle', 'month']);
const MORE_ROUTES = new Set(['more', 'accounts', 'account', 'goals', 'goal', 'data', 'help', 'setup', 'gifts', 'gift', 'giftbuy', 'recurring', 'rec']);

// Every page has the same header: its name, a way back, the bell and you.
// The name comes from the page's own heading, so it is written once.
const FIXED_TITLES = { calendar: 'Calendar', tx: 'Entry', setup: 'Connection' };
function renderTitle() {
  const r = parseRoute();
  const home = !VIEWS[r.name] || r.name === 'dashboard';
  const back = state.back || (HOME_ROUTES.has(r.name) ? '#/' : MORE_ROUTES.has(r.name) && r.name !== 'more' ? '#/more' : ['settings', 'notifications'].includes(r.name) ? '#/' : '');
  const el = $('#topbar .top-title');
  if (!el) return;
  const month = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' }).format(new Date(today() + 'T00:00:00Z'));
  el.innerHTML = home ? (isDark() && state.profile ? `<h1>Hello, ${h(names()[state.profile])}</h1>` : `<div><small>${h(month)}</small><h1><span class="phone-only">Money Buddies</span><span class="wide-only">Home</span></h1></div>`)
    : `${back ? `<a class="icon-btn ${state.back ? '' : 'phone-only'}" href="${h(back)}" aria-label="Back">${icon('back', 26)}</a>` : ''}<h1>${h(FIXED_TITLES[r.name] || state.title || 'Money Buddies')}</h1>`;
}
function dressPage(r, main) {
  document.body.dataset.page = VIEWS[r.name] ? r.name : 'dashboard';
  const back = main.querySelector('.back');
  state.back = back ? back.getAttribute('href') : '';
  back?.remove();
  const h1 = FIXED_TITLES[r.name] || document.body.dataset.page === 'dashboard' ? null : main.querySelector('h1');
  state.title = h1 ? h1.textContent.trim() : '';
  h1?.remove();
  if (r.name === 'settings' || r.name === 'help') foldCards([...main.querySelectorAll('.card')]);
  if (r.name === 'analytics' || r.name === 'reports') foldCards([...main.querySelectorAll('.card')].filter((c) => !c.closest('dialog')).slice(3));
  renderTitle();
}
// Long pages: each block becomes one line that opens when tapped, and stays open.
function foldCards(cards) {
  state.folds ||= new Set();
  for (const c of cards) {
    const head = c.querySelector('h2');
    if (!head) continue;
    const key = head.textContent.trim();
    const box = document.createElement('details'), sum = document.createElement('summary');
    box.className = 'fold';
    sum.innerHTML = `<span>${h(key)}</span>${icon('chev', 22)}`;
    box.open = state.folds.has(key);
    box.addEventListener('toggle', () => state.folds[box.open ? 'add' : 'delete'](key));
    c.replaceWith(box);
    head.remove();
    c.classList.remove('card');
    box.append(sum, c);
  }
}

function renderChrome() {
  const d = data();
  setNames(names());
  const unread = d && state.profile ? unreadFor(d, state.profile).length : 0;
  const who = state.profile ? names()[state.profile] : 'Choose profile';
  const top = $('#topbar');
  // Build the bar once so typing in the search box is never interrupted by a sync.
  // Each control lives in one place only: the bell is the only way to
  // Notifications and the profile picture the only way to Settings.
  if (!top.querySelector('.top-actions')) top.innerHTML = '<div class="top-title"></div><div class="top-actions"></div>';
  renderTitle();
  const r = parseRoute();
  top.querySelector('.top-actions').innerHTML = `
      <a class="icon-btn bell ${r.name === 'notifications' ? 'on' : ''}" href="#/notifications" aria-label="Notifications, ${unread} unread" title="Notifications">${icon('bell', 21)}${unread ? `<span class="badge">${unread > 99 ? '99+' : unread}</span>` : ''}</a>
      ${state.profile ? `<a class="who ${['settings', 'whoami'].includes(r.name) ? 'on' : ''}" href="#/settings" title="Settings (you are ${h(who)})" aria-label="Settings">${mascot(state.profile, 30)}</a>` : ''}`;
  const nav = [['dashboard', '#/', 'home', 'Home'], ['transactions', '#/transactions', 'list', 'History'], ['add', '#/add', 'plus', 'Add'], ['fuel', '#/fuel', 'fuel', 'Fuel'], ['more', '#/more', 'more', 'More']];
  const under = { tx: 'transactions', edit: 'transactions', vehicles: 'fuel' };
  $('#nav').innerHTML = nav.map(([name, href, ic, label]) => {
    const active = (under[r.name] || r.name) === name || (name === 'dashboard' && HOME_ROUTES.has(r.name)) || (name === 'more' && MORE_ROUTES.has(r.name));
    return `<a href="${href}" class="nav-item ${name === 'add' ? 'nav-add' : ''} ${active ? 'active' : ''}">${icon(ic)}<span>${label}</span></a>`;
  }).join('');
  renderSidebar(r);
  let banner = '';
  if (prefs.mode === 'demo') banner += `<div class="banner demo">Demo on this browser. <a href="?as=${otherOf(state.profile || 'me')}#/" target="_blank" rel="noopener">Open as ${h(names()[otherOf(state.profile || 'me')])}</a></div>`;
  if (state.engine && state.needsAuth) banner += `<div class="banner warn">Showing the saved copy from this device (last synced ${h(state.engine.status.lastSynced ? formatDateTime(state.engine.status.lastSynced, tz()) : 'never')}). It may be out of date. <button class="link" data-action="signin">${h(signInLabel())}</button></div>`;
  else if (state.engine && d && state.engine.status.stale && state.engine.status.state !== 'syncing') banner += `<div class="banner warn">Showing the saved copy from ${h(state.engine.status.lastSynced ? formatDateTime(state.engine.status.lastSynced, tz()) : 'an earlier visit')}, not the latest shared data. ${state.engine.status.error ? h(state.engine.status.error) : ''} <button class="link" data-action="refresh">Try again</button></div>`;
  $('#banners').innerHTML = banner;
}

function renderSidebar(r) {
  const gifts = pendingGifts();
  // The computer menu. Phones use the bottom bar and the More page instead,
  // so each screen has exactly one way in on each kind of device.
  const links = [
    'Overview', ['dashboard', '#/', 'home', 'Home'], ['transactions', '#/transactions', 'list', 'History'], ['fuel', '#/fuel', 'fuel', 'Fuel'], ['calendar', '#/calendar', 'cal', 'Calendar'], ['analytics', '#/analytics', 'pie', 'Charts'],
    'Money', ...moneyLinks(gifts), 'App', ...APP_LINKS,
  ];
  const activeName = { tx: 'transactions', edit: 'transactions', vehicles: 'fuel', goal: 'goals', account: 'accounts', reports: 'analytics', budget: 'budgets', gift: 'gifts', giftbuy: 'gifts', rec: 'recurring', month: 'dashboard', more: '' }[r.name] ?? r.name;
  $('#sidebar').innerHTML = `
    <div class="sb-top">
      <span class="sb-brand">${logo(32)}<span>Money Buddies</span></span>
      <button class="icon-btn sb-toggle" data-action="sb-toggle" aria-label="${prefs.sbMini ? 'Expand' : 'Collapse'} the menu" title="${prefs.sbMini ? 'Expand' : 'Collapse'} the menu">${icon('panel', 18)}</button>
    </div>
    <a class="sb-add ${r.name === 'add' ? 'on' : ''}" href="#/add" title="Add entry">${icon('plus', 18)}<span>Add entry</span></a>
    <nav class="sb-nav">${links.map((l) => typeof l === 'string' ? `<div class="sb-label">${h(l)}</div>` : `<a href="${l[1]}" title="${l[3]}" class="${activeName === l[0] ? 'active' : ''}">${icon(l[2], 19)}<span>${l[3]}</span>${l[4] ? `<em>${l[4] > 99 ? '99+' : l[4]}</em>` : ''}</a>`).join('')}</nav>`;
}

// Screens that are not on the bottom bar. Shared by the computer sidebar and
// the phone More page so the two can never drift apart.
function moneyLinks(gifts = 0) {
  return [
    ['budgets', '#/budgets', 'gauge', 'Monthly budget'], ['settle', '#/settle', 'settle', 'Settle up'], ['recurring', '#/recurring', 'repeat', 'Repeat payments'],
    ['goals', '#/goals', 'target', 'Goals'], ['gifts', '#/gifts', 'gift', 'Gifts', gifts], ['accounts', '#/accounts', 'wallet', 'Accounts'],
  ];
}
// The four round buttons on the phone Home. They are left out of the More page, so each has one way in.
const QUICK = [['budgets', '#/budgets', 'gauge', 'Budget'], ['analytics', '#/analytics', 'pie', 'Charts'], ['calendar', '#/calendar', 'cal', 'Calendar'], ['settle', '#/settle', 'settle', 'Settle up']];
const APP_LINKS = [['data', '#/data', 'save', 'Backup'], ['setup', '#/setup', 'link', 'Connection'], ['help', '#/help', 'help', 'Help']];

function renderAll() { renderChrome(); renderPage(true); }

function renderPage(force = false) {
  const r = parseRoute();
  const key = pageKey(r);
  if (!force && key === state.lastPageKey) return;
  state.lastPageKey = key;
  const view = VIEWS[r.name] || VIEWS.dashboard;
  const main = $('#main');
  document.body.classList.toggle('onboarding', !state.engine);
  if (!state.engine && !['setup', 'help'].includes(r.name)) { main.innerHTML = VIEWS.setup(r); return; }
  if (state.engine && !data() && !['setup', 'help', 'settings'].includes(r.name)) {
    const st = state.engine.status;
    main.innerHTML = `<section class="card center">${mascot('together', 64)}<h2>${st.state === 'syncing' ? 'Loading shared data…' : 'Shared data is not loaded'}</h2>
      <p class="muted">${h(st.error || (state.needsAuth ? signInLabel() + ' to load the shared data.' : ''))}</p>
      ${state.needsAuth ? `<button class="btn primary" data-action="signin">${h(signInLabel())}</button>` : '<button class="btn" data-action="refresh">Try again</button>'}</section>`;
    return;
  }
  main.innerHTML = view(r);
  dressPage(r, main);
  main.focus({ preventScroll: true });
  if (r.name === 'add' || r.name === 'edit') updateTxForm($('form[data-form="tx"]'));
  if (r.name === 'rec') updateTxForm($('form[data-form="rec"]'));
  if (r.name === 'fuel' || r.name === 'edit') { const ff = $('form[data-form="fuel"]'); if (ff) { updateTxForm(ff); updateFuel(ff); } }
  if (r.name === 'gifts' && r.q.get('evt')) markRead([r.q.get('evt')]);
  if (r.name === 'tx' && r.q.get('evt')) markRead([r.q.get('evt')]);
}

// ---------------- views ----------------
const VIEWS = {};

const shortDay = (iso) => iso === today() ? 'Today' : iso === addDays(today(), -1) ? 'Yesterday' : iso.slice(0, 4) === today().slice(0, 4) ? formatDate(iso).replace(/ \d{4}$/, '') : formatDate(iso);
const dayRow = (t) => txRow(t, null, null, true);
function txRow(t, _i, _all, noDate = false) {
  const d = data();
  const acc = d.accounts.find((a) => a.id === t.accountId);
  const to = t.toAccountId ? d.accounts.find((a) => a.id === t.toAccountId) : null;
  const sign = t.kind === 'income' ? '+' : t.kind === 'expense' ? '−' : '';
  const car = t.fuel && vehiclesOf(d).find((v) => v.id === t.fuel.vehicle);
  const sub = t.kind === 'transfer' ? `${h(acc?.name || '?')} → ${h(to?.name || '?')}` : [noDate ? '' : shortDay(t.date), names()[t.payer], car?.name, t.note].filter(Boolean).map(h).join(' · ');
  return `<a class="tx-row ${t.deleted ? 'deleted' : ''}" href="#/tx/${encodeURIComponent(t.id)}">
    ${catPic(t.category, t.kind)}
    <span class="tx-main"><strong>${h(t.kind === 'transfer' ? 'Transfer' : t.category)}</strong><small>${sub || h(t.paymentMethod || '')}</small></span>
    <span class="tx-amt ${t.kind}">${sign}${h(formatINR(t.amount))}</span>
  </a>`;
}

// ---------------- planning helpers (monthly budget) ----------------
const R = (p) => formatINR(p);
const VIEWS_ALL = ['me', 'brijesh', 'together', 'all'];
function viewLabel(v) {
  const n = names();
  const me = state.profile || 'me';
  return v === me ? 'You' : v === otherOf(me) ? n[v] : v === 'together' ? 'Together' : 'Everyone';
}
function viewSwitch(view, hrefFor) {
  const me = state.profile || 'me';
  return `<div class="view-switch" role="tablist">${[me, otherOf(me), 'together', 'all'].map((v) => `<a role="tab" class="${v === view ? 'active' : ''}" href="${hrefFor(v)}">${h(viewLabel(v))}</a>`).join('')}</div>`;
}
function daysIn(monthKey) { const [y, m] = monthKey.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function catColor(i) { return CAT_COLORS[i % CAT_COLORS.length]; }

// The plan for a view this month: money set aside, how it is split, what is spent.
function planFor(view, monthKey = periodOf(today(), 'month')) {
  const d = data();
  const b = budgetFor(d, view);
  const range = periodRange(monthKey, 'month');
  const spentBy = new Map(byCategory(d, { view, ...range }).map((c) => [c.category, c.amount]));
  const rows = Object.entries(b.categories).map(([category, limit]) => ({ category, limit, spent: spentBy.get(category) || 0 })).sort((x, y) => y.limit - x.limit);
  const split = rows.reduce((s, x) => s + x.limit, 0);
  const planned = split || b.total;
  const spent = summarize(d, { view, ...range }).expense;
  const asg = assignFor(d, monthKey);
  if (view === 'together') for (const x of rows) { x.who = asg.map[x.category] || null; x.by = togetherSpentBy(d, x.category, range); }
  return { set: b.set, money: b.total, split, planned, unsplit: Math.max(0, b.total - split), spent, left: planned - spent, rows, spentBy, assignFrom: asg.from };
}

// Together categories that one person looks after this month.
function jobsFor(person, monthKey = periodOf(today(), 'month')) {
  if (person !== 'me' && person !== 'brijesh') return [];
  return planFor('together', monthKey).rows.filter((x) => x.who === person);
}
function jobsBlock(person, { title, link = true } = {}) {
  const jobs = jobsFor(person);
  if (!jobs.length) return '';
  const n = names();
  return `<div class="jobs"><div class="jobs-head">${mascot(person, 22)}<b>${h(title || (person === state.profile ? 'You look after these Together categories' : `${n[person]} looks after these Together categories`))}</b>${link ? '<a href="#/budgets?owner=together">Together budget</a>' : ''}</div>
    ${jobs.map((x) => { const pct = x.limit ? x.spent / x.limit : 0; return `<div class="job"><span>${h(x.category)}</span><small>${h(R(x.spent))} of ${h(R(x.limit))}</small><div class="bud-bar"><i class="${levelOf(pct)}" style="width:${Math.min(100, pct * 100)}%"></i></div></div>`; }).join('')}</div>`;
}
function levelOf(pct) { return pct >= 1 ? 'over' : pct >= 0.8 ? 'warn' : ''; }

function splitBar(rows) {
  return `<div class="split-bar">${rows.map((x, i) => `<i style="flex:${x.limit};background:${catColor(i)}" title="${h(x.category)} ${h(R(x.limit))}"></i>`).join('')}</div>`;
}
function splitTable(rows) {
  return `<div class="split-table"><div class="split-row head"><span>Category</span><span>Planned</span><span>Spent</span><span>Left</span></div>${rows.map((x, i) => {
    const pct = x.limit ? x.spent / x.limit : 0;
    const cls = levelOf(pct);
    const n = names();
    const whoLine = x.by ? `<small class="split-who">${x.who ? `${mascot(x.who, 16)} ${h(n[x.who])} looks after it` : 'Both of you'}${x.by.me || x.by.brijesh ? ` · ${h(n.me)} ${h(R(x.by.me))}, ${h(n.brijesh)} ${h(R(x.by.brijesh))}` : ''}</small>` : '';
    return `<div class="split-row"><span class="split-cat"><div><i class="dot" style="background:${catColor(i)}"></i>${h(x.category)}</div>${whoLine}<div class="bud-bar"><i class="${cls}" style="width:${Math.min(100, pct * 100)}%"></i></div></span><span>${h(R(x.limit))}</span><span>${h(R(x.spent))}</span><span class="left ${cls}">${x.limit - x.spent < 0 ? '−' + h(R(x.spent - x.limit)) : h(R(x.limit - x.spent))}</span></div>`;
  }).join('')}</div>`;
}
function splitAlerts(plan) {
  const over = plan.rows.filter((x) => x.limit && x.spent > x.limit);
  const near = plan.rows.filter((x) => x.limit && x.spent <= x.limit && x.spent / x.limit >= 0.8);
  if (!over.length && !near.length) return '';
  const parts = [];
  if (over.length) parts.push(`<b>${h(over.map((x) => x.category).join(', '))} ${over.length === 1 ? 'is' : 'are'} over ${over.length === 1 ? 'its' : 'their'} share.</b>`);
  if (near.length) parts.push(`${h(near.map((x) => `${x.category} has used ${Math.round((x.spent / x.limit) * 100)}%`).join(', '))}.`);
  return `<div class="bud-alert ${over.length ? 'over' : ''}">${icon('alert', 18)}<div>${parts.join(' ')}</div></div>`;
}
function editOwner(view) { return view === 'all' ? (state.profile || 'me') : view; }


// Monthly series cumulative per day, for the trend chart.
function cumulative(view, monthKey, uptoDay) {
  const range = periodRange(monthKey, 'month');
  const days = dailyTotals(data(), { view, ...range });
  const out = [];
  let run = 0;
  const n = Math.min(uptoDay, daysIn(monthKey));
  for (let i = 1; i <= n; i++) { run += days.get(`${monthKey}-${String(i).padStart(2, '0')}`)?.expense || 0; out.push(run); }
  return out;
}
// What was spent and earned, for chart overlays. Single days list the biggest entries;
// longer ranges list the biggest categories.
function entryLabel(t) { return t.note ? `${t.category} · ${t.note.length > 24 ? t.note.slice(0, 23) + '…' : t.note}` : t.category; }
function spendDetail(list, byCat) {
  let income = 0;
  const exp = [];
  for (const t of list) { if (t.kind === 'income') income += t.amount; else if (t.kind === 'expense') exp.push(t); }
  let items;
  if (byCat) {
    const m = new Map();
    for (const t of exp) m.set(t.category, (m.get(t.category) || 0) + t.amount);
    items = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, amount]) => ({ label, amount }));
  } else items = exp.sort((a, b) => b.amount - a.amount).map((t) => ({ label: entryLabel(t), amount: t.amount }));
  return { income, expense: exp.reduce((a, t) => a + t.amount, 0), items: items.slice(0, 3), more: Math.max(0, items.length - 3) };
}
function viewTxs(view, from, to) { const f = viewFilter(view); return activeTx(data()).filter((t) => t.kind !== 'transfer' && f(t) && inRange(t, from, to)); }
function rangeDetail(view, from, to) { return spendDetail(viewTxs(view, from, to), from !== to); }
// Per-day details for a month, indexed from day 1.
function monthDetail(view, monthKey, uptoDay) {
  const byDay = new Map();
  for (const t of viewTxs(view, `${monthKey}-01`, periodRange(monthKey, 'month').to)) { if (!byDay.has(t.date)) byDay.set(t.date, []); byDay.get(t.date).push(t); }
  const out = [];
  for (let i = 1; i <= Math.min(uptoDay, daysIn(monthKey)); i++) out.push(spendDetail(byDay.get(`${monthKey}-${String(i).padStart(2, '0')}`) || [], false));
  return out;
}
const monShort = (monthKey) => new Date(monthKey + '-01T00:00:00Z').toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' });
function whereItWent(view, range) {
  const cats = byCategory(data(), { view, ...range });
  const total = cats.reduce((s, c) => s + c.amount, 0);
  const top = cats.slice(0, 6);
  const rest = cats.slice(6).reduce((s, c) => s + c.amount, 0);
  if (!total) return `<p class="empty">${icon('pie', 22)} No spending in this period yet.</p>`;
  const rows = [...top, ...(rest ? [{ category: 'Everything else', amount: rest }] : [])];
  return `<div class="went">${rows.map((c) => `<div>${catPic(c.category)}<span>${h(c.category)}<i style="width:${Math.max(3, (c.amount / Math.max(rows[0].amount, rest)) * 100)}%"></i></span><b>${h(R(c.amount))}<small>${Math.round((c.amount / total) * 100)}%</small></b></div>`).join('')}</div>`;
}

// Filter button with a drop-down: this month, last month, 7 days, this year, custom dates.
function filterMenu({ current, label, view, monthHref }) {
  const t = today();
  const opt = (key, text, href) => `<a class="${current === key ? 'on' : ''}" href="${href}">${h(text)}${current === key ? `<span>${icon('check', 16)}</span>` : ''}</a>`;
  const thisM = periodOf(t, 'month');
  return `<details class="filter-wrap"><summary class="filter-btn">${icon('filter', 16)} ${h(label)} <span class="dd-caret">${icon('chev', 14)}</span></summary>
    <div class="dropdown">
      ${opt('month', 'This month', monthHref(thisM))}
      ${opt('last', 'Last month', monthHref(previousPeriod(thisM, 'month')))}
      ${opt('7d', 'Last 7 days', `#/calendar?${new URLSearchParams({ range: '7d', view })}`)}
      ${opt('year', 'This year', `#/calendar?${new URLSearchParams({ range: 'year', view })}`)}
      <div class="dd-sep"></div>
      <form class="dd-custom" data-form="calrange"><b>Custom dates</b><input type="hidden" name="view" value="${h(view)}">
        <div class="row2"><input type="date" name="from" required aria-label="From" value="${h(t.slice(0, 8) + '01')}"><input type="date" name="to" required aria-label="To" value="${h(t)}"></div>
        <button class="btn small primary" type="submit">Apply</button></form>
    </div></details>`;
}

VIEWS.dashboard = (r) => {
  const d = data();
  const view = VIEWS_ALL.includes(r.q.get('v')) ? r.q.get('v') : (state.profile || 'all');
  const t = today();
  const month = periodOf(t, 'month');
  const prevMonth = previousPeriod(month, 'month');
  const range = periodRange(month, 'month');
  const dayNum = Number(t.slice(8));
  const s = summarize(d, { view, ...range });
  const prevSame = summarize(d, { view, from: `${prevMonth}-01`, to: `${prevMonth}-${String(Math.min(dayNum, daysIn(prevMonth))).padStart(2, '0')}` });
  const f = viewFilter(view);
  const recent = activeTx(d).filter(f).sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1)).slice(0, 5);
  const plan = planFor(view);
  const pct = plan.planned ? plan.spent / plan.planned : 0;
  const leftDays = daysIn(month) - dayNum;
  const prevName = monShort(prevMonth);
  const change = prevSame.expense ? Math.round(((s.expense - prevSame.expense) / prevSame.expense) * 100) : null;
  const name = view === state.profile ? '' : view === 'all' ? 'both of you' : view === 'together' ? 'together' : names()[view];
  const forWho = name ? `, ${h(name)}` : '';
  const bar = plan.set ? `<div class="hero-bar"><i style="width:${Math.min(100, pct * 100)}%"></i></div>
      <p>${plan.left < 0 ? `${h(R(-plan.left))} over your ${h(R(plan.planned))} budget` : `${h(R(plan.left))} left of ${h(R(plan.planned))}`}</p>` : '';
  const compare = `<p>${change === null ? `${leftDays} ${leftDays === 1 ? 'day' : 'days'} left this month` : change === 0 ? `Same as ${h(prevName)} by this date` : Math.abs(change) > 200 ? `${h(prevName)} was ${h(R(prevSame.expense))} by this date` : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than ${h(prevName)} by this date`}</p>`;
  const balance = h(R(totalBalance(d, view))), spent = h(R(s.expense)), income = h(R(s.income));
  // The dark card leads with the balance, the light one with the month's spending.
  const hero = isDark()
    ? `<div><h2>Balance${forWho}</h2><b class="hero-val">${balance}</b>${bar}</div><dl><div><dt>Spent this month</dt><dd>${spent}</dd></div><div><dt>Income</dt><dd>${income}</dd></div></dl>`
    : `<div><h2>Spent this month${forWho}</h2><b class="hero-val">${spent}</b>${bar || compare}</div><dl><div><dt>Income</dt><dd>${income}</dd></div><div><dt>Balance</dt><dd>${balance}</dd></div></dl>`;
  return `
  ${viewSwitch(view, (v) => `#/?v=${v}`)}
  <div class="home-grid"><div>
    <section class="hero">${hero}</section>
    <nav class="quick" aria-label="Shortcuts">${QUICK.map(([, href, ic, label]) => `<a href="${href}"><i>${icon(ic, 23)}</i>${h(label)}</a>`).join('')}</nav>
    ${monthCard(view, month)}
    ${eveningDue() ? dayCloseBlock() : ''}
    <section class="home-list"><h2>${isDark() ? 'Latest' : 'Recent'}</h2>
      ${recent.length ? `<div class="tx-list">${recent.map(txRow).join('')}</div>` : `<p class="empty">${icon('list', 22)} Nothing recorded yet. Tap + to add your first one.</p>`}</section>
  </div><div>
    ${eveningDue() ? '' : dayCloseBlock()}
    <section class="card"><h2>Where it went</h2>${whereItWent(view, range)}</section>
  </div></div>`;
};



// ---------------- the month in UPI and cash ----------------
const monLong = (m) => new Date(m + '-01T00:00:00Z').toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
const signed = (v) => (v < 0 ? '-' : '') + R(Math.abs(v));
function monthRows(rows) {
  return `<div class="month-table"><span></span><b>${icon('phone', 17)} UPI</b><b>${icon('cash', 17)} Cash</b>
    ${rows.map(([label, v, cls = '']) => `<span class="${cls}">${h(label)}</span>${[v.upi, v.cash].map((x) => `<span class="num ${cls} ${x ? '' : 'nil'}">${h(signed(x))}</span>`).join('')}`).join('')}</div>`;
}
// Home: what this month began with and what is there now. The full month is one tap away.
function monthCard(view, month) {
  if (view !== 'me' && view !== 'brijesh') return '';
  const m = monthMoney(data(), view, month), mine = view === state.profile;
  if (!m.set) return mine ? `<section class="card"><h2>${h(monLong(month))} opening balance</h2><p class="hint">Enter how much you had in UPI and in cash when the month began.</p>
    <a class="btn primary" href="#/month">Set opening balance</a></section>` : '';
  return `<a class="month-card" href="#/month?${new URLSearchParams({ who: view })}"><h2>In hand now <small>${h(monLong(month))} ${icon('chev', 16)}</small></h2>
    <div class="pots">${[['upi', 'phone', 'UPI'], ['cash', 'cash', 'Cash']].map(([k, ic, label]) => `<div><span>${icon(ic, 20)} ${label}</span><b>${h(signed(m.closing[k]))}</b><small>Began ${h(signed(m.opening[k]))}</small></div>`).join('')}</div></a>`;
}
VIEWS.month = (r) => {
  const d = data(), now = periodOf(today(), 'month');
  const who = ['me', 'brijesh'].includes(r.q.get('who')) ? r.q.get('who') : state.profile || 'me';
  const asked = r.q.get('m') || '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) && asked <= now ? asked : now;
  const m = monthMoney(d, who, month), prev = previousPeriod(month, 'month'), mine = who === state.profile, open = month === now;
  const next = open ? '' : periodOf(addDays(periodRange(month, 'month').to, 1), 'month');
  const link = (x) => `#/month?${new URLSearchParams({ who, m: x })}`;
  const moved = m.moved.upi || m.moved.cash;
  const used = m.spent.upi + m.spent.cash, had = m.opening.upi + m.opening.cash + m.income.upi + m.income.cash;
  const fixed = m.byHand && monthMoney(d, who, prev).set ? { upi: m.opening.upi - m.before.upi, cash: m.opening.cash - m.before.cash } : null;
  const inputs = `<form class="form" data-form="opening" data-month="${month}" novalidate>
      <div class="row2 keep"><label class="field"><span>UPI / bank (₹)</span><input name="upi" inputmode="decimal" autocomplete="off" placeholder="0" value="${m.set && m.opening.upi > 0 ? h(amountToInput(m.opening.upi)) : ''}"></label>
      <label class="field"><span>Cash (₹)</span><input name="cash" inputmode="decimal" autocomplete="off" placeholder="0" value="${m.set && m.opening.cash > 0 ? h(amountToInput(m.opening.cash)) : ''}"></label></div>
      <p class="form-error" role="alert"></p><button class="btn primary" type="submit">Save opening balance</button></form>`;
  return `<h1>${h(mine ? 'Month balance' : `${names()[who]}'s month`)}</h1>
  <div class="narrow"><nav class="month-nav" aria-label="Month"><a class="icon-btn" href="${link(prev)}" aria-label="${h(monLong(prev))}">${icon('back', 20)}</a><b>${h(monLong(month))} ${month.slice(0, 4)}</b>${next ? `<a class="icon-btn" href="${link(next)}" aria-label="${h(monLong(next))}">${icon('chev', 20)}</a>` : '<span></span>'}</nav>
  ${m.set ? `<section class="hero"><div><h2>${open ? 'Left now' : `Left at the end of ${h(monLong(month))}`}</h2><b class="hero-val">${h(signed(m.closing.upi + m.closing.cash))}</b>
      ${had > 0 ? `<div class="hero-bar"><i style="width:${Math.min(100, (used / had) * 100)}%"></i></div><p>${h(R(used))} spent of ${h(R(had))}</p>` : ''}</div></section>
    <section class="card">${monthRows([['Opening', m.opening], ['Income', m.income], ['Spent', { upi: -m.spent.upi, cash: -m.spent.cash }], ...(moved ? [['Moved', m.moved]] : []), [open ? 'Now' : 'Closing', m.closing, 'end']])}
    <p class="hint">${open ? `What is left on the last day of ${h(monLong(month))} becomes the next month's opening balance.` : `This was carried to ${h(monLong(next))}.`}${moved ? ' Moved is transfers and settle-up payments.' : ''}${m.joint ? ` ${h(R(m.joint))} paid from a joint account is not counted here.` : ''}${fixed && (fixed.upi || fixed.cash) ? ` The opening was corrected by hand: ${h(monLong(prev))} closed at ${h(signed(m.before.upi))} UPI and ${h(signed(m.before.cash))} cash.` : ''}</p></section>
    ${mine ? `<details class="more-fields"><summary><span><b>Correct the opening balance</b></span>${icon('chev', 18)}</summary>${inputs}</details>` : ''}`
    : `<section class="card"><h2>Opening balance</h2>${mine ? `<p class="hint">How much you had on 1 ${h(monLong(month))}, before any spending. Later months carry forward by themselves.</p>${inputs}` : `<p class="empty">${h(names()[who])} has not set an opening balance for this month.</p>`}</section>`}</div>`;
};

// ---------------- closing the day ----------------
function addDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function hourNow() { return Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: tz() }).format(new Date())) % 24; }
function closureOf(p, date) { return (data()?.closures || []).find((c) => c.id === closureId(p, date)); }
function closingStarted() { return (data().closures || []).length > 0; }
function myEntriesOn(p, date) { return activeTx(data()).filter((t) => t.date === date && t.payer === p && t.kind === 'expense'); }

// Was the day a good one? With a monthly budget: under or over the day's share.
// Without one: money in minus money out.
function dayResult(p, date) {
  const d = data();
  const month = date.slice(0, 7);
  const tot = dailyTotals(d, { view: p, from: date, to: date }).get(date) || { expense: 0, income: 0 };
  const plan = planFor(p, month);
  if (plan.planned > 0) {
    const limit = Math.round(plan.planned / daysIn(month) / 100) * 100;
    const diff = limit - tot.expense;
    const dayNum = Number(date.slice(8));
    const days = dailyTotals(d, { view: p, from: `${month}-01`, to: date });
    let under = 0;
    for (let i = 1; i <= dayNum; i++) if ((days.get(`${month}-${String(i).padStart(2, '0')}`)?.expense || 0) <= limit) under++;
    const soFar = limit * dayNum - summarize(d, { view: p, from: `${month}-01`, to: date }).expense;
    return { good: diff >= 0, title: diff >= 0 ? `Good day: ${R(diff)} under your limit` : `Over by ${R(-diff)} today`, sub: `Spent ${R(tot.expense)} of today's ${R(limit)} share of your monthly budget.`,
      stats: [['Spent today', R(tot.expense)], ['Earned today', R(tot.income)], ['Month so far', `${R(Math.abs(soFar))} ${soFar >= 0 ? 'under' : 'over'}`, soFar >= 0 ? 'savings' : 'expense'], ['Days under limit', `${under} of ${dayNum}`]] };
  }
  const net = tot.income - tot.expense;
  return { good: net >= 0, title: net > 0 ? `Profit today: ${R(net)}` : net === 0 ? 'Break-even day: nothing spent' : `Loss today: ${R(-net)} spent`, sub: tot.income ? `Earned ${R(tot.income)}, spent ${R(tot.expense)}.` : 'Set a monthly budget to see whether each day stays under its share.',
    stats: [['Spent today', R(tot.expense)], ['Earned today', R(tot.income)]] };
}

function dayCloseBlock() {
  const d = data();
  if (!state.profile) return '';
  const n = names();
  const me = state.profile, other = otherOf(me);
  const t = today(), y = addDays(t, -1);
  const status = (p) => {
    const c = closureOf(p, t);
    return `<div class="dc-person ${c ? 'done' : ''}">${mascot(p, 28)}<div><b>${h(n[p])}</b><small>${c ? `Done · ${c.count} ${c.count === 1 ? 'entry' : 'entries'} · ${h(R(c.total))}` : 'Not closed yet'}</small></div>${c ? '<span class="tick">' + icon('check', 14) + '</span>' : ''}</div>`;
  };
  const notes = [];
  if (d.settings.missedDayAlerts !== false && closingStarted()) {
    if (!closureOf(me, y)) notes.push(`<div class="dc-note warn">You did not close yesterday (${h(formatDate(y))}). Add anything missing, then <button class="link" data-action="close-day" data-date="${y}">close yesterday</button>.</div>`);
    if (!closureOf(other, y)) notes.push(`<div class="dc-note">${h(n[other])} has not closed yesterday (${h(formatDate(y))}) yet.</div>`);
  }
  const mine = closureOf(me, t);
  const count = myEntriesOn(me, t).length;
  const res = mine ? dayResult(me, t) : null;
  return `<section class="card day-close">
    <div class="card-head"><h2>Today</h2><small class="muted">${h(formatDate(t))}</small></div>
    <p class="muted">${mine ? 'You closed today. Added something later? Close again to update it.' : count ? `You added ${count} ${count === 1 ? 'expense' : 'expenses'} today. When you are done, close the day.` : 'Add what you spent today with +, then close the day. No spending? Close it anyway.'}</p>
    <div class="dc-people">${status(me)}${status(other)}</div>
    ${res ? `<div class="day-result ${res.good ? '' : 'loss'}"><span class="dr-ic">${icon(res.good ? 'in' : 'out', 22)}</span><b>${h(res.title)}</b><small>${h(res.sub)}</small></div>
      <div class="dr-split">${res.stats.map(([k, v, c]) => `<span>${h(k)} <b class="${c || ''}">${h(v)}</b></span>`).join('')}</div>` : ''}
    ${notes.join('')}
    <div class="actions"><button class="btn ${mine ? '' : 'primary'}" data-action="close-day" data-date="${t}">${icon('check', 18)} ${mine ? 'Close again' : 'Done for today'}</button></div>
  </section>`;
}

// From 8 in the evening until the day is closed, Home puts the Today card first.
function eveningDue() {
  const d = data();
  if (matchMedia('(min-width: 1100px)').matches) return false; // on a computer it is already at the top, in the right column
  return !!d && !!state.profile && d.settings.nightlyReminder !== false && hourNow() >= 20 && !closureOf(state.profile, today());
}

// ---------------- monthly PDF ----------------
function reportBytes(month) { return buildMonthlyReport(data(), month, { names: names(), today: today() }); }
async function uploadReport(month) {
  const parents = prefs.folderId ? [prefs.folderId] : await state.adapter.parents().catch(() => []);
  return DriveAdapter.uploadFile(auth.getToken, { name: reportFileName(month), mimeType: 'application/pdf', bytes: reportBytes(month), parents });
}
async function autoMonthlyReport() {
  const d = data();
  if (prefs.mode !== 'drive' || !d || !state.profile || state.needsAuth || state.reportBusy) return;
  if (d.settings.autoMonthlyPdf === false) return;
  const month = previousPeriod(periodOf(today(), 'month'), 'month');
  if ((d.reports || []).some((r) => r.id === month && r.status === 'saved')) return;
  const range = periodRange(month, 'month');
  if (!activeTx(d).some((t) => t.date >= range.from && t.date <= range.to)) return;
  state.reportBusy = true;
  try {
    const claim = await state.engine.commit(opClaimReport(month, ctx()));
    if (!claim || !claim.claimed) return;
    const file = await uploadReport(month);
    await state.engine.commit(opSaveReport(month, file.id, ctx()));
    toast(`${periodLabel(month, 'month')} report saved to Google Drive${file.inSharedFolder ? ' (shared folder)' : ' (your My Drive)'}.`, { kind: 'ok', timeout: 6000 });
  } catch (err) {
    console.warn('auto report failed', err && err.message);
  } finally { state.reportBusy = false; }
}

function nextMonth(key) {
  let [y, m] = key.split('-').map(Number);
  m += 1; if (m === 13) { m = 1; y += 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

// Month calendar: each day shows what was spent, shaded by how much.
// Days outside [from, to] are dimmed when a custom range is shown.
function calendarBlock({ month, view = 'all', selected = null, linkBase = '#/calendar', from = null, to = null, extra = {} }) {
  const d = data();
  const range = periodRange(month, 'month');
  const days = dailyTotals(d, { view, ...range });
  const max = Math.max(0, ...[...days.values()].map((x) => x.expense));
  const level = (v) => (!v ? 0 : max === 0 ? 1 : v / max > 0.75 ? 4 : v / max > 0.5 ? 3 : v / max > 0.25 ? 2 : 1);
  const t = today();
  const head = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<span>${x}</span>`).join('');
  const body = monthGrid(month).map((week) => week.map((day) => {
    if (!day) return '<span class="cal-pad"></span>';
    const x = days.get(day);
    const out = (from && day < from) || (to && day > to);
    const cls = ['cal-day', `lv${out ? 0 : level(x?.expense)}`, day === t ? 'today' : '', day === selected ? 'sel' : '', day > t ? 'future' : '', out ? 'out' : ''].join(' ');
    const q = new URLSearchParams({ month, view, ...extra, day });
    return `<a class="${cls}" href="${linkBase}?${q}" aria-label="${h(formatDate(day))}: spent ${h(formatINR(x?.expense || 0))}">
      <b>${Number(day.slice(8))}</b>${x?.expense ? `<small>${h(shortAmt(x.expense))}</small>` : x?.income ? '<small class="inc">+</small>' : ''}${x?.expense ? `<span class="who-dots">${x.byPayer.me ? '<i class="me"></i>' : ''}${x.byPayer.brijesh ? '<i class="brijesh"></i>' : ''}</span>` : ''}</a>`;
  }).join('')).join('');
  return `<div class="cal"><div class="cal-head">${head}</div><div class="cal-grid">${body}</div>
    <div class="cal-legend"><span>Less</span><i class="lv1"></i><i class="lv2"></i><i class="lv3"></i><i class="lv4"></i><span>More</span><span class="who-key"><i class="me"></i>${h(names().me)} <i class="brijesh"></i>${h(names().brijesh)}</span></div></div>`;
}

function shortAmt(paise) {
  const r = paise / 100;
  if (r >= 100000) return `${(r / 100000).toFixed(1)}L`;
  if (r >= 1000) return `${(r / 1000).toFixed(r >= 10000 ? 0 : 1)}k`;
  return String(Math.round(r));
}

function monthsBetween(from, to) {
  const out = [];
  let m = from.slice(0, 7);
  while (m <= to.slice(0, 7) && out.length < 12) { out.push(m); m = nextMonth(m); }
  return out;
}
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Work out the date range the calendar filter asks for.
function calRange(q) {
  const t = today();
  const thisM = periodOf(t, 'month');
  const range = q.get('range');
  if (range === '7d') return { key: '7d', label: 'Last 7 days', from: addDays(t, -6), to: t };
  if (range === 'year') return { key: 'year', label: `This year (${t.slice(0, 4)})`, from: `${t.slice(0, 4)}-01-01`, to: `${t.slice(0, 4)}-12-31` };
  if (range === 'custom' && ISO.test(q.get('from') || '') && ISO.test(q.get('to') || '')) {
    let from = q.get('from'), to = q.get('to');
    if (from > to) [from, to] = [to, from];
    return { key: 'custom', label: `${formatDate(from)} – ${formatDate(to)}`, from, to };
  }
  const month = /^\d{4}-\d{2}$/.test(q.get('month') || '') ? q.get('month') : thisM;
  const r = periodRange(month, 'month');
  return { key: month === thisM ? 'month' : month === previousPeriod(thisM, 'month') ? 'last' : 'other', month, label: periodLabel(month, 'month'), ...r };
}

VIEWS.calendar = (r) => {
  const d = data();
  const n = names();
  const t = today();
  const view = VIEWS_ALL.includes(r.q.get('view')) ? r.q.get('view') : 'all';
  const rg = calRange(r.q);
  const single = !!rg.month;
  const extra = single ? {} : rg.key === 'custom' ? { range: 'custom', from: rg.from, to: rg.to } : { range: rg.key };
  const selected = r.q.get('day') && r.q.get('day') >= rg.from && r.q.get('day') <= rg.to ? r.q.get('day') : (t >= rg.from && t <= rg.to ? t : null);
  const days = dailyTotals(d, { view, from: rg.from, to: rg.to });
  const s = summarize(d, { view, from: rg.from, to: rg.to });
  const lastCounted = t < rg.to ? t : rg.to;
  const elapsed = lastCounted < rg.from ? 0 : Math.round((Date.parse(lastCounted) - Date.parse(rg.from)) / 864e5) + 1;
  const spentDays = [...days.entries()].filter(([day, x]) => x.expense > 0 && day <= lastCounted).length;
  const top = [...days.entries()].sort((a, b) => b[1].expense - a[1].expense)[0];
  const f = viewFilter(view);
  const dayTx = selected ? activeTx(d).filter((x) => x.date === selected && f(x)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)) : [];
  const dayTot = selected ? days.get(selected) || { expense: 0, income: 0, byPayer: { me: 0, brijesh: 0 } } : null;
  const base = (v) => `#/calendar?${new URLSearchParams(single ? { month: rg.month, view: v } : { ...extra, view: v })}`;
  const net = s.income - s.expense;
  return `
  <div class="cal-title">
    ${single ? `<a class="icon-btn" href="#/calendar?${new URLSearchParams({ month: previousPeriod(rg.month, 'month'), view })}" aria-label="Previous month">${icon('back', 20)}</a>` : ''}
    <h1>${h(single ? new Date(rg.month + '-15T00:00:00Z').toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : rg.label)}</h1>
    ${single ? `<a class="icon-btn" href="#/calendar?${new URLSearchParams({ month: nextMonth(rg.month), view })}" aria-label="Next month">${icon('chev', 20)}</a>` : ''}
    <span style="margin-left:auto"></span>
    ${filterMenu({ current: rg.key, label: rg.key === 'month' ? 'This month' : rg.key === 'last' ? 'Last month' : rg.label, view, monthHref: (m) => `#/calendar?${new URLSearchParams({ month: m, view })}` })}
  </div>
  ${viewSwitch(view, base)}
  <div class="stat-row">
    <div class="stat"><small>Spent</small><b class="expense">${h(R(s.expense))}</b></div>
    <div class="stat"><small>Daily average</small><b>${h(R(elapsed ? Math.round(s.expense / elapsed / 100) * 100 : 0))}</b></div>
    <div class="stat"><small>No-spend days</small><b class="savings">${Math.max(0, elapsed - spentDays)}</b></div>
    <div class="stat"><small>${net >= 0 ? 'Profit' : 'Loss'} (in − out)</small><b class="${net >= 0 ? 'savings' : 'expense'}">${h(R(Math.abs(net)))}</b></div>
  </div>
  <div class="${single ? '' : 'cal-months'}">${(single ? [rg.month] : monthsBetween(rg.from, rg.to)).map((m) => `<section class="card">${single ? '' : `<h2>${h(periodLabel(m, 'month'))}</h2>`}${calendarBlock({ month: m, view, selected, from: single ? null : rg.from, to: single ? null : rg.to, extra })}</section>`).join('')}</div>
  ${top && top[1].expense ? `<p class="hint">Biggest day: ${h(formatDate(top[0]))} · ${h(R(top[1].expense))}</p>` : ''}
  ${selected ? `<section class="card" style="margin-top:14px">
    <div class="card-head"><h2>${h(formatDate(selected))}</h2></div>
    <div class="mini-totals"><span>Spent ${money(dayTot.expense, 'expense')}</span><span>Income ${money(dayTot.income, 'income')}</span></div>
    ${dayTot.expense ? `<div class="who-split">${['me', 'brijesh'].map((p) => `<div class="ws ${p}">${mascot(p, 26)}<span>${h(n[p])}</span><b>${h(R(dayTot.byPayer[p]))}</b></div>`).join('')}</div>` : ''}
    ${dayTx.length ? `<div class="tx-list">${dayTx.map(txRow).join('')}</div>` : `<p class="empty">${icon('cal', 22)} Nothing spent this day.</p>`}
  </section>` : ''}`;
};

function tipsBlock(view, limit = 4) {
  const tips = spendingTips(data(), { view, today: today(), names: names(), limit });
  return `<section class="card tips">
    <div class="card-head"><h2>Ways to spend less</h2></div>
    ${tips.length ? tips.map((t) => `<div class="tip ${t.tone}"><span class="tip-ic">${icon(t.tone === 'warn' ? 'out' : 'chart', 18)}</span><div><strong>${h(t.title)}</strong><p>${h(t.text)}</p></div></div>`).join('')
      : `<p class="empty">${mascot('together', 36)} Spending looks steady. Tips appear here as you record more entries.</p>`}
  </section>`;
}

const PLAN_LABEL = { 'on-track': 'On track', short: 'Needs a push', 'no-date': 'No target month', overdue: 'Past target month', reached: 'Reached' };

function goalBlock(g, bal) {
  const plan = goalPlan(g, data(), bal, today());
  return goalBlockInner(g, bal, plan);
}

function goalBlockInner(g, bal, plan) {
  const p = goalProgress(g, bal);
  const n = names();
  const hint = plan.status === 'short' && plan.cuts.length ? `Cut ${h(plan.cuts[0].category)} by ${h(formatINR(plan.cuts[0].cut))}/month to stay on plan`
    : plan.needPerMonth ? `Save ${h(formatINR(plan.needPerMonth))}/month${g.targetMonth ? ' until ' + h(periodLabel(g.targetMonth, 'month')) : ''}`
    : plan.etaMonths ? `About ${plan.etaMonths} month${plan.etaMonths === 1 ? '' : 's'} at your current savings` : '';
  const chip = `<span class="chip st-${plan.status}">${PLAN_LABEL[plan.status] || ''}</span>`;
  return `<a class="goal" href="#/goal/${encodeURIComponent(g.id)}">
    <div class="goal-head">${mascot(g.owner, 24)}<strong>${h(g.name)}</strong>${chip}</div>
    ${progressBar(p.pct)}
    <div class="goal-foot"><span>${money(p.saved, 'savings')} of ${h(formatINR(g.target))} · ${p.pct}%</span><span class="muted">${p.next ? `${h(formatINR(p.toNext))} to ${p.next}%` : 'Goal reached!'}</span></div>
    ${hint ? `<p class="goal-hint">${hint}</p>` : ''}
  </a>`;
}

// The filtered list behind the Transactions page (and its CSV export).
function txQuery(q) {
  const d = data();
  const view = VIEWS_ALL.includes(q.get('view')) ? q.get('view') : 'all';
  const kind = ['expense', 'income', 'transfer'].includes(q.get('kind')) ? q.get('kind') : 'all';
  const pay = PAYMENT_METHODS.includes(q.get('pay')) ? q.get('pay') : 'all';
  const month = q.get('month') === 'all' || /^\d{4}-\d{2}$/.test(q.get('month') || '') ? q.get('month') : periodOf(today(), 'month');
  const custom = ISO.test(q.get('from') || '') && ISO.test(q.get('to') || '');
  const range = custom ? { from: q.get('from'), to: q.get('to') } : month === 'all' ? {} : periodRange(month, 'month');
  const text = (q.get('q') || '').toLowerCase().trim();
  const cat = (q.get('cat') || '').trim();
  const showDeleted = q.get('deleted') === '1';
  const f = viewFilter(view);
  let list = d.transactions.filter((t) => (showDeleted || !t.deleted) && f(t) && (kind === 'all' || t.kind === kind) && (pay === 'all' || t.paymentMethod === pay) && (!cat || t.category === cat) && inRange(t, range.from, range.to));
  if (text) {
    const n = names();
    list = list.filter((t) => `${t.category} ${t.note} ${t.scope} ${t.paymentMethod || ''} ${n[t.payer]} ${formatINR(t.amount)}`.toLowerCase().includes(text));
  }
  list.sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1));
  return { list, view, kind, pay, cat, month, custom, range, text: q.get('q') || '', showDeleted };
}

VIEWS.transactions = (r) => {
  const d = data();
  const n = names();
  const x = txQuery(r.q);
  const { list, view, kind, month, cat } = x;
  const thisM = periodOf(today(), 'month');
  const months = [...new Set([thisM, ...d.transactions.map((t) => t.date.slice(0, 7))])].sort().reverse();
  const cats = [...new Set([...d.settings.expenseCategories, ...d.settings.incomeCategories, ...d.transactions.map((t) => t.category).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
  const groups = new Map();
  for (const t of list) { if (!groups.has(t.date)) groups.set(t.date, []); groups.get(t.date).push(t); }
  const dateVal = x.custom ? 'custom' : month;
  const active = [view !== 'all', kind !== 'all', x.pay !== 'all', !!cat, x.custom || month !== thisM, x.showDeleted].filter(Boolean).length;
  const opt = (v, label, cur) => `<option value="${h(v)}" ${v === cur ? 'selected' : ''}>${h(label)}</option>`;
  const dateLabel = x.custom ? `${formatDate(x.range.from)} – ${formatDate(x.range.to)}` : month === 'all' ? 'All time' : periodLabel(month, 'month');
  return `
  <div class="page-head"><div><h1>History</h1><p>${list.length} ${list.length === 1 ? 'entry' : 'entries'} · ${h(dateLabel)}${cat ? ' · ' + h(cat) : ''}</p></div></div>
  <form class="tx-filters" data-form="filters">
    <label class="tx-search">${icon('search', 18)}<input name="q" type="search" placeholder="Search" aria-label="Search transactions" value="${h(x.text)}"></label>
    <details class="filter-dd">
      <summary class="btn">${icon('filter', 17)}<span>Filter</span>${active ? `<em class="filter-count">${active}</em>` : ''}</summary>
      <div class="filter-panel">
        <div class="filter-head"><h2>Filters</h2><button type="button" class="icon-btn" data-action="filter-close" aria-label="Close filters">${icon('close', 20)}</button></div>
        <div class="filter-body">
        <label class="field"><span>Category</span><select name="cat">${opt('', 'All categories', cat)}${cats.map((c) => opt(c, c, cat)).join('')}</select></label>
        <label class="field"><span>Date</span><select name="date">${opt('all', 'All time', dateVal)}${months.map((m) => opt(m, periodLabel(m, 'month'), dateVal)).join('')}${opt('custom', 'Custom dates…', dateVal)}</select></label>
        <div class="row2 filter-custom"><label class="field"><span>From</span><input type="date" name="from" value="${h(x.custom ? x.range.from : '')}"></label><label class="field"><span>To</span><input type="date" name="to" value="${h(x.custom ? x.range.to : '')}"></label></div>
        <label class="field"><span>Person</span><select name="view">${opt('all', 'Everyone', view)}${opt('me', n.me, view)}${opt('brijesh', n.brijesh, view)}${opt('together', 'Together (Shared + Home)', view)}</select></label>
        <label class="field"><span>Type</span><select name="kind">${opt('all', 'All types', kind)}${opt('expense', 'Expenses', kind)}${opt('income', 'Income', kind)}${opt('transfer', 'Transfers', kind)}</select></label>
        <label class="field"><span>Payment method</span><select name="pay">${opt('all', 'Any payment method', x.pay)}${PAYMENT_METHODS.map((m) => opt(m, m, x.pay)).join('')}</select></label>
        <label class="check"><input type="checkbox" name="deleted" value="1" ${x.showDeleted ? 'checked' : ''}> Show deleted entries</label>
        </div>
        <div class="filter-foot"><a class="btn" href="#/transactions">Clear</a><button class="btn primary" type="submit">Apply</button></div>
      </div>
    </details>
  </form>
  ${list.length ? [...groups.entries()].map(([date, txs]) => `<section class="day"><h2>${h(shortDay(date))}<span>${h(R(txs.reduce((a, t) => a + (t.kind === 'expense' && !t.deleted ? t.amount : 0), 0)))}</span></h2><div class="tx-list">${txs.map(dayRow).join('')}</div></section>`).join('') : `<p class="empty card">${icon('search', 22)} No transactions match.</p>`}`;
};

function csvOf(list) {
  const d = data();
  const n = names();
  const acc = (id) => d.accounts.find((a) => a.id === id)?.name || '';
  const esc = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['Date', 'Type', 'Amount (INR)', 'Category', 'Marked as', 'Paid by', 'Account', 'To account', 'Payment method', 'Note', 'Deleted', 'Vehicle', 'Meter (km)', 'Litres']];
  for (const t of list) rows.push([t.date, t.kind, (t.amount / 100).toFixed(2), t.kind === 'transfer' ? '' : t.category, t.kind === 'transfer' ? '' : t.scope, n[t.payer], acc(t.accountId), t.toAccountId ? acc(t.toAccountId) : '', t.paymentMethod || '', t.note, t.deleted ? 'yes' : '', t.fuel ? vehiclesOf(d).find((v) => v.id === t.fuel.vehicle)?.name || '' : '', t.fuel ? t.fuel.odo : '', t.fuel ? (t.amount / t.fuel.rate).toFixed(2) : '']);
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}

VIEWS.tx = (r) => {
  const d = data();
  const n = names();
  const t = d.transactions.find((x) => x.id === r.id);
  if (!t) return `<section class="card center"><h2>Transaction not found</h2><p class="muted">It may not have synced yet.</p><button class="btn" data-action="refresh">Refresh</button></section>`;
  const acc = d.accounts.find((a) => a.id === t.accountId);
  const to = t.toAccountId ? d.accounts.find((a) => a.id === t.toAccountId) : null;
  const events = d.events.filter((e) => e.txId === t.id).sort((a, b) => (a.at < b.at ? -1 : 1));
  const fr = t.fuel && !t.deleted ? fuelRows(d, t.fuel.vehicle).find((x) => x.t.id === t.id) : null;
  const evLabel = { 'tx.created': 'added', 'tx.updated': 'edited', 'tx.deleted': 'deleted' };
  return `
  <a class="back" href="#/transactions">${icon('back', 18)} History</a>
  <section class="card tx-detail form narrow ${t.deleted ? 'deleted' : ''}">
    <div class="tx-detail-head">${catPic(t.category, t.kind)}
      <div><h1>${money(t.amount, t.kind)}</h1><p>${h(t.kind === 'transfer' ? 'Transfer' : t.category)}${t.deleted ? ' · <strong class="expense">Deleted</strong>' : ''}</p></div></div>
    ${fr ? `<div class="fuel-done">${vehiclePic(vehiclesOf(d).find((v) => v.id === t.fuel.vehicle)?.type)}<div><b>${fr.kml ? h(formatKm(fr.kml)) + ' km/L' : 'Mileage comes with the next full tank'}</b><small>${fr.kml ? `${h(formatKm(fr.km))} km, ${h(formatINR(Math.round(fr.perKm)))} per km` : fr.full ? 'This fill is the starting point.' : 'This was a part fill.'}${fr.drop ? `<br>${fr.drop}% below usual. Check tyre pressure and service.` : ''}</small></div></div>
    <a class="btn primary big wa" href="${h(waLink(prefs.wa, fuelMessage(d, t)))}" target="_blank" rel="noopener">Send to WhatsApp</a>` : ''}
    <dl class="detail">
      ${t.fuel ? `<div><dt>Vehicle</dt><dd>${h(vehiclesOf(d).find((v) => v.id === t.fuel.vehicle)?.name || '?')}</dd></div><div><dt>Meter</dt><dd>${h(formatKm(t.fuel.odo))} km</dd></div><div><dt>Fuel</dt><dd>${(t.amount / t.fuel.rate).toFixed(2)} L at ${h(formatINR(t.fuel.rate))}</dd></div>` : ''}
      <div><dt>Type</dt><dd>${h(t.kind[0].toUpperCase() + t.kind.slice(1))}</dd></div>
      <div><dt>${t.kind === 'income' ? 'Received by' : 'Paid by'}</dt><dd>${mascot(t.payer, 20)} ${h(n[t.payer])}</dd></div>
      <div><dt>${t.kind === 'transfer' ? 'From' : 'Account'}</dt><dd>${h(acc?.name || '?')}</dd></div>
      ${to ? `<div><dt>To</dt><dd>${h(to.name)}</dd></div>` : ''}
      ${t.paymentMethod ? `<div><dt>Payment method</dt><dd>${h(t.paymentMethod)}</dd></div>` : ''}
      ${t.kind !== 'transfer' ? `<div><dt>Marked</dt><dd><span class="pill scope-${t.scope.toLowerCase()}">${h(t.scope)}</span></dd></div>` : ''}
      <div><dt>Date</dt><dd>${h(formatDate(t.date))}</dd></div>
      ${t.note ? `<div><dt>Note</dt><dd>${h(t.note)}</dd></div>` : ''}
      <div><dt>Recorded</dt><dd>${h(n[t.createdBy])} · ${h(formatDateTime(t.createdAt, tz()))}</dd></div>
      ${t.deleted ? `<div><dt>Deleted</dt><dd>${h(n[t.deletedBy])} · ${h(formatDateTime(t.deletedAt, tz()))}${t.deleteReason ? ' · ' + h(t.deleteReason) : ''}</dd></div>` : ''}
    </dl>
    ${t.deleted ? '' : `<div class="actions"><a class="btn" href="#/edit/${encodeURIComponent(t.id)}">${icon('edit', 18)} Edit</a><button class="btn danger" data-action="toggle-delete">Delete</button></div>
    <form class="delete-box hidden" data-form="delete" data-id="${h(t.id)}" data-version="${t.version}">
      <p>Deleting keeps a record in the history and tells ${h(n[otherOf(state.profile || 'me')])}.</p>
      <input name="reason" maxlength="200" placeholder="Reason (optional), e.g. entered twice">
      <button class="btn danger" type="submit">Delete this entry</button>
    </form>`}
  </section>
  <section class="card form narrow"><h2>History</h2><ul class="history">${events.map((e) => `<li>${mascot(e.actor, 20)} <strong>${h(n[e.actor])}</strong> ${evLabel[e.type] || 'changed'} it · ${h(formatDateTime(e.at, tz()))}${e.type === 'tx.updated' && e.prev ? ` <span class="muted">(was ${h(formatINR(e.prev.amount))}, ${h(e.prev.category)})</span>` : ''}</li>`).join('')}</ul></section>`;
};

// Quick-pick categories shown as chips above the full list.
// ---------- category box: type to search, pick, or add a new one ----------
function catList(form) { const s = data().settings; return form.kind?.value === 'income' ? s.incomeCategories : s.expenseCategories; }
function comboOpen(input) {
  const box = input.parentElement.querySelector('.combo-list');
  const cats = catList(input.form);
  const q = input.value.trim().toLowerCase();
  const typing = input.dataset.typing === '1';
  const match = typing && q ? [...cats.filter((c) => c.toLowerCase().startsWith(q)), ...cats.filter((c) => !c.toLowerCase().startsWith(q) && c.toLowerCase().includes(q))] : cats;
  const exact = cats.some((c) => c.toLowerCase() === q);
  const opts = match.slice(0, 8).map((c) => `<div class="combo-opt ${c === input.value ? 'on' : ''}" role="option" data-cat="${h(c)}">${h(c)}</div>`);
  if (typing && q && !exact) opts.push(`<div class="combo-opt add" role="option" data-new="${h(input.value.trim())}">${icon('plus', 16)} Add “${h(input.value.trim())}” as a new category</div>`);
  box.innerHTML = opts.join('') || '<div class="combo-empty">No categories</div>';
  box.hidden = false; input.setAttribute('aria-expanded', 'true');
  box.querySelector('.combo-opt')?.classList.add('hl');
}
function comboClose(input) { const box = input?.parentElement?.querySelector('.combo-list'); if (box) box.hidden = true; input?.setAttribute('aria-expanded', 'false'); }
function comboPick(input, opt) {
  input.value = opt.dataset.cat || opt.dataset.new;
  input.dataset.touched = '1'; input.dataset.value = input.value; input.dataset.typing = '';
  comboClose(input);
  updateTxForm(input.form);
}
// Before saving: match the typed name to a saved category (any case), or save it as a new one.
async function resolveCategory(form) {
  if (!form.category || form.kind?.value === 'transfer') return true;
  const typed = form.category.value.replace(/\s+/g, ' ').trim();
  const err = form.querySelector('.form-error');
  if (!typed) { if (err) err.textContent = 'Type or pick a category.'; form.category.focus(); return false; }
  const kindKey = form.kind?.value === 'income' ? 'incomeCategories' : 'expenseCategories';
  const cats = data().settings[kindKey];
  const found = cats.find((c) => c.toLowerCase() === typed.toLowerCase());
  if (found) { form.category.value = found; return true; }
  const name = typed[0].toUpperCase() + typed.slice(1);
  if (cats.length >= 60) { if (err) err.textContent = 'You have 60 categories already. Remove one in Settings first.'; return false; }
  const r = await save(opUpdateSettings({ [kindKey]: [...cats, name] }, ctx()), { ok: `New category “${name}” saved.` });
  if (!r) return false;
  form.category.value = name;
  return true;
}
document.addEventListener('focusin', (e) => { if (e.target.classList?.contains('combo-in')) { e.target.dataset.typing = ''; comboOpen(e.target); e.target.select(); } });
document.addEventListener('input', (e) => { if (e.target.classList?.contains('combo-in')) { e.target.dataset.typing = '1'; e.target.dataset.touched = '1'; comboOpen(e.target); } });
document.addEventListener('click', (e) => { const i = e.target; if (i.classList?.contains('combo-in') && i.dataset.typing !== '1') { i.select(); if (i.parentElement.querySelector('.combo-list').hidden) comboOpen(i); } });
document.addEventListener('focusout', (e) => { if (e.target.classList?.contains('combo-in')) setTimeout(() => comboClose(e.target), 150); });
document.addEventListener('pointerdown', (e) => { const opt = e.target.closest?.('.combo-opt'); if (!opt) return; e.preventDefault(); comboPick(opt.closest('.combo').querySelector('.combo-in'), opt); });
document.addEventListener('keydown', (e) => {
  const input = e.target;
  if (!input.classList?.contains('combo-in')) return;
  const box = input.parentElement.querySelector('.combo-list');
  if (box.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { comboOpen(input); e.preventDefault(); return; }
  if (box.hidden) return;
  const opts = [...box.querySelectorAll('.combo-opt')];
  let i = opts.findIndex((o) => o.classList.contains('hl'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    opts[i]?.classList.remove('hl');
    i = e.key === 'ArrowDown' ? Math.min(opts.length - 1, i + 1) : Math.max(0, i - 1);
    opts[i]?.classList.add('hl'); opts[i]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') { if (opts[i]) { e.preventDefault(); comboPick(input, opts[i]); } }
  else if (e.key === 'Escape') { e.stopPropagation(); comboClose(input); }
});

const FAST_EXPENSE = ['Food & dining', 'Groceries', 'Shopping', 'Bills & utilities', 'Travel', 'Health', 'Home supplies', 'Rent', 'Other'];
const LAST_PAY = 'mb-last-pay';

// Date, person, account, method and marking: shared by the entry and fuel forms.
function payFields(v) {
  const n = names();
  return `<label class="field"><span>Date</span><input type="date" name="date" value="${h(v.date)}" max="2100-12-31" required></label>
      <fieldset class="seg"><legend data-payer-label>Paid by</legend>
        ${['me', 'brijesh'].map((p) => `<label class="${p}"><input type="radio" name="payer" value="${p}" ${v.payer === p ? 'checked' : ''}><span>${mascot(p, 22)} ${h(n[p])}</span></label>`).join('')}
      </fieldset>
      <div class="row2">
        <label class="field"><span data-account-label>Account</span><select name="accountId" data-value="${h(v.accountId)}">${accountOptions(v)}</select></label>
        <label class="field not-transfer"><span>Payment method</span><select name="paymentMethod">${PAYMENT_METHODS.map((m) => `<option ${v.paymentMethod === m ? 'selected' : ''}>${h(m)}</option>`).join('')}</select></label>
        <label class="field transfer-only"><span>To account</span><select name="toAccountId" data-value="${h(v.toAccountId || '')}">${accountOptions(v)}</select></label>
      </div>
      <fieldset class="seg not-transfer"><legend>Marked as</legend>
        ${SCOPES.map((x) => `<label class="scope-${x.toLowerCase()}"><input type="radio" name="scope" value="${x}" ${v.scope === x ? 'checked' : ''}><span>${x}</span></label>`).join('')}
      </fieldset>`;
}
const lastPayMethod = () => { const m = localStorage.getItem(LAST_PAY); return PAYMENT_METHODS.includes(m) ? m : 'UPI'; };

function txForm(t, kindDefault) {
  const isEdit = !!t;
  const v = t || { kind: kindDefault, amount: null, payer: state.profile || 'me', accountId: '', toAccountId: '', category: '', scope: 'Personal', date: today(), note: '', paymentMethod: lastPayMethod() };
  return `
  ${isEdit ? `<a class="back" href="#/tx/${encodeURIComponent(t.id)}">${icon('back', 18)} Back</a>` : ''}
  <h1>${isEdit ? 'Edit entry' : 'Add entry'}</h1>
  <form class="card form narrow easy" data-form="tx" ${isEdit ? `data-id="${h(t.id)}" data-version="${t.version}"` : ''} novalidate>
    <fieldset class="seg" ${isEdit ? 'disabled' : ''}><legend class="sr">Type</legend>
      ${['expense', 'income', 'transfer'].map((k) => `<label class="${k}"><input type="radio" name="kind" value="${k}" ${v.kind === k ? 'checked' : ''}><span>${k[0].toUpperCase() + k.slice(1)}</span></label>`).join('')}
    </fieldset>
    <label class="field amount-field"><span>How much?</span><i>₹</i><input name="amount" inputmode="decimal" autocomplete="off" placeholder="0" value="${h(amountToInput(v.amount))}" required ${isEdit ? '' : 'autofocus'}></label>
    <div class="field not-transfer"><div class="cat-chips" data-chips role="group" aria-label="Category"></div>
      <p class="hint petrol-hint" hidden>To track mileage too, <a href="#/fuel">log it as a fuel fill</a>.</p></div>
    <label class="field"><span>Note (optional)</span><input name="note" maxlength="200" value="${h(v.note)}" placeholder="e.g. weekly vegetables"></label>
    <details class="more-fields" ${isEdit ? 'open' : ''}><summary><span><b>Date, person and account</b><small data-sum></small></span>${icon('chev', 18)}</summary>
      <div class="field not-transfer"><span>Other category</span>
        <div class="combo"><input name="category" class="combo-in" data-value="${h(v.category)}" autocomplete="off" spellcheck="false" maxlength="40" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="Category" placeholder="Type or pick a category"><div class="combo-list" role="listbox" hidden></div></div></div>
      ${payFields(v)}
      <div class="field only-expense"><span>App or shop</span><div class="shop-chips" role="group" aria-label="App or shop">${MERCHANTS.map((m) => `<button type="button" class="shop-chip" data-action="pick-shop" data-shop="${h(m.name)}"><i style="background:${m.color};color:${m.ink || '#fff'}">${h((m.short || m.name)[0])}</i>${h(m.short || m.name)}</button>`).join('')}</div></div>
    </details>
    <p class="hint transfer-only">Transfers move money between accounts. They are not counted as income or expenses.</p>
    <p class="form-error" role="alert"></p>
    <button class="btn primary big" type="submit">${isEdit ? 'Save changes' : 'Save'}</button>
  </form>`;
}

function accountOptions(v) {
  const d = data();
  const ownerRank = { [v.payer]: 0, [otherOf(v.payer)]: 1, together: 2 };
  return d.accounts.filter((a) => !a.archived || a.id === v.accountId || a.id === v.toAccountId)
    .sort((x, y) => ownerRank[x.owner] - ownerRank[y.owner] || (x.type === 'cash') - (y.type === 'cash') || x.name.localeCompare(y.name))
    .map((a) => `<option value="${h(a.id)}" data-owner="${a.owner}">${h(a.name)}</option>`).join('');
}

VIEWS.add = (r) => txForm(null, ['expense', 'income', 'transfer'].includes(r.q.get('kind')) ? r.q.get('kind') : 'expense');
VIEWS.edit = (r) => {
  const t = data().transactions.find((x) => x.id === r.id);
  if (!t || t.deleted) return `<section class="card center"><h2>Cannot edit</h2><p>This entry was not found or is deleted.</p></section>`;
  return t.fuel ? fuelForm(t) : txForm(t);
};

// Keeps the add/edit and recurring forms consistent as choices change.
function updateTxForm(form) {
  if (!form) return;
  const d = data();
  const kind = form.kind.value;
  const payer = form.payer.value;
  form.classList.toggle('is-transfer', kind === 'transfer');
  form.classList.toggle('is-income', kind === 'income');
  const shop = merchantOf(form.note?.value);
  form.querySelectorAll('.shop-chip').forEach((b) => b.classList.toggle('on', !!shop && b.dataset.shop === shop.name));
  const pl = form.querySelector('[data-payer-label]');
  if (pl) pl.textContent = kind === 'income' ? 'Received by' : kind === 'transfer' ? 'Whose transfer' : 'Paid by';
  const al = form.querySelector('[data-account-label]');
  if (al) al.textContent = kind === 'income' ? 'Into account' : kind === 'transfer' ? 'From account' : 'Paid from account';
  const fixSelect = (sel, allowOwners) => {
    const want = sel.dataset.touched ? sel.value : sel.dataset.value || '';
    for (const o of sel.options) {
      const ok = allowOwners.includes(o.dataset.owner);
      o.hidden = !ok; o.disabled = !ok;
    }
    const usable = [...sel.options].filter((o) => !o.disabled);
    const keep = usable.find((o) => o.value === want);
    const fallback = usable.find((o) => o.dataset.owner === allowOwners[0]) || usable[0];
    sel.value = keep ? want : fallback ? fallback.value : '';
  };
  fixSelect(form.accountId, [payer, 'together']);
  if (kind !== 'transfer' && form.paymentMethod) form.accountId.value = payAccount(d, payer, form.paymentMethod.value, form.accountId.value);
  if (kind === 'transfer' && form.toAccountId) fixSelect(form.toAccountId, OWNERS);
  const cats = kind === 'income' ? d.settings.incomeCategories : d.settings.expenseCategories;
  const catSel = form.category;
  if (!catSel.dataset.touched) {
    const dv = catSel.dataset.value;
    catSel.value = dv && (cats.includes(dv) || form.dataset.id) ? dv : form.querySelector('[data-chips]') ? '' : cats[0] || '';
  }
  const chips = form.querySelector('[data-chips]');
  if (chips) {
    const fast = kind === 'income' ? cats.slice(0, 6) : FAST_EXPENSE.filter((c) => cats.includes(c));
    if (catSel.value && !fast.includes(catSel.value)) fast.unshift(catSel.value);
    chips.innerHTML = fast.map((c) => `<button type="button" class="cat-chip ${c === catSel.value ? 'on' : ''}" data-action="pick-cat" data-cat="${h(c)}" aria-pressed="${c === catSel.value}">${catPic(c, kind)}<span>${h(c)}</span></button>`).join('');
  }
  const hint = form.querySelector('.petrol-hint');
  if (hint) hint.hidden = kind !== 'expense' || catSel.value !== 'Petrol' || !!form.dataset.id;
  // A transfer needs its accounts, so show them.
  if (kind === 'transfer' && form.querySelector('.more-fields')) form.querySelector('.more-fields').open = true;
  const sum = form.querySelector('[data-sum]');
  if (sum) sum.textContent = [form.date.value === today() ? 'Today' : formatDate(form.date.value), names()[payer], form.accountId.selectedOptions[0]?.textContent, kind === 'transfer' ? '' : form.paymentMethod.value].filter(Boolean).join(' · ');
}

// ---------------- analytics ----------------
const A_CHARTS = [['trend', 'Spending trend'], ['inout', 'Income vs expenses'], ['cats', 'Category table'], ['weekly', 'Weekly spending'], ['people', 'Who spent'], ['pay', 'Payment methods'], ['shops', 'Apps & shops'], ['weekday', 'Day of the week'], ['scope', 'Personal, Shared, Home'], ['top', 'Biggest expenses'], ['table', 'Period table']];

function analyticsOpts(q) {
  const view = VIEWS_ALL.includes(q.get('view')) ? q.get('view') : 'all';
  const period = ['week', 'month', 'quarter', 'year'].includes(q.get('period')) ? q.get('period') : 'month';
  const t = today();
  const thisM = periodOf(t, 'month');
  const rangeKey = ['month', 'last', '3m', 'year', 'custom'].includes(q.get('range')) ? q.get('range') : 'month';
  let from, to, label;
  if (rangeKey === 'last') { const m = previousPeriod(thisM, 'month'); ({ from, to } = periodRange(m, 'month')); label = periodLabel(m, 'month'); }
  else if (rangeKey === '3m') { from = periodRange(previousPeriod(previousPeriod(thisM, 'month'), 'month'), 'month').from; to = periodRange(thisM, 'month').to; label = 'Last 3 months'; }
  else if (rangeKey === 'year') { from = `${t.slice(0, 4)}-01-01`; to = `${t.slice(0, 4)}-12-31`; label = `This year (${t.slice(0, 4)})`; }
  else if (rangeKey === 'custom' && ISO.test(q.get('from') || '') && ISO.test(q.get('to') || '')) { from = q.get('from'); to = q.get('to'); if (from > to) [from, to] = [to, from]; label = `${formatDate(from)} – ${formatDate(to)}`; }
  else { ({ from, to } = periodRange(thisM, 'month')); label = 'This month'; }
  const hidden = new Set((q.get('hide') || '').split(',').filter(Boolean));
  const kind = q.get('kind') === 'income' ? 'income' : 'expense';
  const compare = q.get('compare') !== '0';
  return { view, period, rangeKey: from ? rangeKey : 'month', from, to, label, hidden, kind, compare };
}

// Income and spending per period, including weeks (Monday to Sunday).
function periodSeries(view, period, count) {
  if (period !== 'week') return series(data(), { view, period, count, today: today() });
  const t = today();
  const dow = (new Date(t + 'T00:00:00Z').getUTCDay() + 6) % 7;
  let start = addDays(t, -dow);
  const out = [];
  for (let i = 0; i < count; i++) {
    const end = addDays(start, 6);
    out.unshift({ key: start, label: `${Number(start.slice(8))} ${new Date(start + 'T00:00:00Z').toLocaleString('en-IN', { month: 'short', timeZone: 'UTC' })}`, ...summarize(data(), { view, from: start, to: end }) });
    start = addDays(start, -7);
  }
  return out;
}

function hbars(rows, cls = '') {
  const max = Math.max(1, ...rows.map((r) => r.amount));
  return rows.map((r) => `<div class="hbar ${r.cls || cls}"><span>${h(r.label)}</span><div><i style="width:${r.amount ? Math.max(2, (r.amount / max) * 100) : 0}%${r.color ? ';background:' + r.color : ''}"></i></div>${money(r.amount)}</div>`).join('') || '<p class="empty">Nothing in this period.</p>';
}

VIEWS.analytics = (r) => {
  const d = data();
  const n = names();
  const o = analyticsOpts(r.q);
  const { view, from, to } = o;
  const f = viewFilter(view);
  const txs = activeTx(d).filter((t) => f(t) && inRange(t, from, to));
  const s = summarize(d, { view, from, to });
  const spanDays = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  const pFrom = addDays(from, -spanDays), pTo = to > today() && from <= today() ? addDays(pFrom, Math.round((Date.parse(today()) - Date.parse(from)) / 864e5)) : addDays(from, -1); // part of a period is compared with the same part before
  const ps = summarize(d, { view, from: pFrom, to: pTo });
  const delta = (a, b, upIsBad) => {
    if (!o.compare || b <= 0) return '';
    if (a < 0 !== b < 0) return `<span class="kpi-sub">${b < 0 ? 'Overspent' : 'Saved'} ${h(R(Math.abs(b)))} the period before</span>`;
    if (Math.abs(a - b) > b * 2) return `<span class="kpi-sub">Was ${h(R(b))} the period before</span>`;
    const pct = Math.round(((a - b) / b) * 100);
    if (!pct) return '<span class="kpi-sub">Same as the period before</span>';
    const bad = upIsBad ? pct > 0 : pct < 0;
    return `<span class="kpi-sub"><b class="${bad ? 'up' : 'down'}">${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'}</b> than the period before</span>`;
  };
  const show = (k) => !o.hidden.has(k);
  const count = o.period === 'week' ? 8 : o.period === 'month' ? 6 : o.period === 'quarter' ? 4 : 3;
  const rows = periodSeries(view, o.period, count).map((x) => { const rg = o.period === 'week' ? { from: x.key, to: addDays(x.key, 6) } : periodRange(x.key, o.period); const dt = rangeDetail(view, rg.from, rg.to); return { ...x, items: dt.items, more: dt.more }; });
  const thisM = periodOf(today(), 'month');
  const singleMonth = from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && to === periodRange(from.slice(0, 7), 'month').to;
  const trendMonth = singleMonth ? from.slice(0, 7) : thisM;
  const trendUpto = trendMonth === thisM ? Number(today().slice(8)) : daysIn(trendMonth);
  const pm = previousPeriod(trendMonth, 'month');
  const byPay = new Map();
  for (const t of txs) if (t.kind === 'expense') byPay.set(t.paymentMethod || 'Not set', (byPay.get(t.paymentMethod || 'Not set') || 0) + t.amount);
  const wd = [0, 0, 0, 0, 0, 0, 0];
  const wdDays = [0, 0, 0, 0, 0, 0, 0];
  for (let day = from; day <= to && day <= today(); day = addDays(day, 1)) wdDays[(new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7]++;
  for (const t of txs) if (t.kind === 'expense') wd[(new Date(t.date + 'T00:00:00Z').getUTCDay() + 6) % 7] += t.amount;
  const wdNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const scope = byScope(d, { view, from, to });
  const people = ['me', 'brijesh'].map((p) => ({ label: n[p], amount: txs.filter((t) => t.kind === 'expense' && t.payer === p).reduce((a, t) => a + t.amount, 0), cls: `who-${p}` }));
  const top = txs.filter((t) => t.kind === 'expense').sort((a, b) => b.amount - a.amount).slice(0, 6);
  const cats = byCategory(d, { view, from, to, kind: o.kind });
  const prevCats = new Map(byCategory(d, { view, from: pFrom, to: pTo, kind: o.kind }).map((c) => [c.category, c.amount]));
  const weekly = periodSeries(view, 'week', 8).map((w) => { const dt = rangeDetail(view, w.key, addDays(w.key, 6)); return { label: w.label, amount: w.expense, income: w.income, items: dt.items, more: dt.more }; });
  const qs = (over) => { const p = new URLSearchParams(r.q); for (const [k, v] of Object.entries(over)) { if (v === null) p.delete(k); else p.set(k, v); } return '#/analytics?' + p; };
  return `
  <div class="welcome"><div><h1>Charts</h1><p>${h(o.label)} · ${h(viewLabel(view))}</p></div>
    <div class="actions"><button class="btn" data-action="open-sheet" data-sheet="a-sheet">${icon('filter', 18)} Filters & options</button></div></div>
  <div class="quick-filters">${[['month', 'This month'], ['last', 'Last month'], ['3m', 'Last 3 months'], ['year', 'This year']].map(([k, l]) => `<a class="qf ${o.rangeKey === k ? 'active' : ''}" href="${qs({ range: k, from: null, to: null })}">${l}</a>`).join('')}</div>
  ${viewSwitch(view, (v) => qs({ view: v }))}
  <div class="kpis">
    <div class="kpi income"><div class="kpi-top">Income<span class="kpi-ic">${icon('in', 18)}</span></div><span class="kpi-val income">${h(R(s.income))}</span>${delta(s.income, ps.income, false)}</div>
    <div class="kpi expense"><div class="kpi-top">Spent<span class="kpi-ic">${icon('out', 18)}</span></div><span class="kpi-val expense">${h(R(s.expense))}</span>${delta(s.expense, ps.expense, true)}</div>
    <div class="kpi"><div class="kpi-top">${s.savings >= 0 ? 'Saved' : 'Overspent'}<span class="kpi-ic">${icon('wallet', 18)}</span></div><span class="kpi-val ${s.savings >= 0 ? 'savings' : 'expense'}">${h(R(Math.abs(s.savings)))}</span>${delta(s.savings, ps.savings, false)}</div>
    <div class="kpi budget"><div class="kpi-top">Savings rate<span class="kpi-ic">${icon('gauge', 18)}</span></div><span class="kpi-val">${s.savingsRate === null ? '–' : Math.round(s.savingsRate * 100) + '%'}</span><span class="kpi-sub">Average spend ${h(R(Math.round(s.expense / Math.max(1, Math.min(spanDays, Math.round((Date.parse(today() < to ? today() : to) - Date.parse(from)) / 864e5) + 1)) / 100) * 100))} a day</span></div>
  </div>
  ${show('trend') ? `<section class="card"><div class="card-head"><h2>Spending trend</h2><div class="legend"><span><i class="lg cur"></i>${h(monShort(trendMonth))}</span><span><i class="lg prev"></i>${h(monShort(pm))}</span></div></div>
    ${(() => { const cur = cumulative(view, trendMonth, trendUpto), prev = cumulative(view, pm, 31); return Math.max(0, ...cur, ...prev) <= 0 ? `<p class="empty">${icon('chart', 22)} No spending to chart yet.</p>` : trendChart({ cur, prev, days: Math.max(daysIn(trendMonth), daysIn(pm)), detail: monthDetail(view, trendMonth, trendUpto), month: monShort(trendMonth), prevMonth: monShort(pm) }); })()}</section>` : ''}
  ${show('inout') ? `<section class="card"><div class="card-head"><h2>Income vs expenses</h2>
      <div class="tabs small" style="margin:0">${[['week', 'Weekly'], ['month', 'Monthly'], ['quarter', 'Quarterly'], ['year', 'Yearly']].map(([k, l]) => `<a class="tab ${o.period === k ? 'active' : ''}" href="${qs({ period: k })}">${l}</a>`).join('')}</div></div>
    <div class="legend"><span><i class="lg income"></i>Income</span><span><i class="lg expense"></i>Expenses</span><span>· labels show savings</span></div>${barChart(rows)}</section>` : ''}
  <div class="grid2">
    ${show('cats') && cats.length ? `<section class="card"><h2>Category detail</h2><table class="report"><thead><tr><th>Category</th><th>Amount</th><th>Share</th>${o.compare ? '<th>Change</th>' : ''}</tr></thead><tbody>${cats.map((c) => {
      const tot = cats.reduce((a, x) => a + x.amount, 0);
      const pv = prevCats.get(c.category) || 0;
      const ch = pv ? Math.round(((c.amount - pv) / pv) * 100) : null;
      return `<tr><td>${h(c.category)}</td><td>${money(c.amount)}</td><td>${Math.round((c.amount / tot) * 100)}%</td>${o.compare ? `<td class="${ch === null ? 'muted' : (o.kind === 'expense' ? ch > 0 : ch < 0) ? 'expense' : 'savings'}">${ch === null ? 'new' : (ch > 0 ? '+' : '') + ch + '%'}</td>` : ''}</tr>`;
    }).join('')}</tbody></table></section>` : ''}
    ${show('weekly') ? `<section class="card"><h2>Weekly spending · last 8 weeks</h2>${simpleBars(weekly)}</section>` : ''}
    ${show('people') ? `<section class="card"><h2>Who spent</h2>${hbars(people)}<p class="hint">Shared and Home spending is counted for the person who paid.</p></section>` : ''}
    ${show('shops') ? (() => { const shops = byMerchant(txs).slice(0, 8); return `<section class="card"><h2>Apps & shops</h2>${shops.length ? `<div class="shop-rows">${shops.map((x) => `<a class="shop-row" href="#/transactions?month=all&q=${encodeURIComponent(x.merchant.name)}"><i style="background:${x.merchant.color};color:${x.merchant.ink || '#fff'}">${h((x.merchant.short || x.merchant.name)[0])}</i><span><b>${h(x.merchant.name)}</b><small>${x.count} ${x.count === 1 ? 'order' : 'orders'} · ${h(x.merchant.category)}</small></span><b>${h(R(x.amount))}</b><em style="--w:${Math.max(4, Math.round((x.amount / shops[0].amount) * 100))}%;--c:${x.merchant.color}"></em></a>`).join('')}</div>` : '<p class="empty">Pick Blinkit, Swiggy, Amazon and others when you add an expense to see them here.</p>'}</section>`; })() : ''}
    ${show('pay') ? `<section class="card"><h2>Payment methods</h2>${hbars([...byPay.entries()].sort((a, b) => b[1] - a[1]).map(([label, amount], i) => ({ label, amount, color: catColor(i) })))}</section>` : ''}
    ${show('weekday') ? `<section class="card"><h2>Average spend by day of the week</h2>${simpleBars(wd.map((v, i) => ({ label: wdNames[i], amount: wdDays[i] ? Math.round(v / wdDays[i]) : 0 })))}</section>` : ''}
    ${show('scope') ? `<section class="card"><h2>Personal, Shared, Home</h2>${hbars(SCOPES.map((x) => ({ label: x, amount: scope[x], cls: `scope-${x.toLowerCase()}` })))}</section>` : ''}
    ${show('top') ? `<section class="card"><h2>Biggest expenses</h2>${top.length ? `<div class="tx-list">${top.map(txRow).join('')}</div>` : '<p class="empty">No spending in this period.</p>'}</section>` : ''}
    ${tipsBlock(view, 4)}
  </div>
  ${show('table') ? `<section class="card"><h2>${{ week: 'Weeks', month: 'Months', quarter: 'Quarters', year: 'Years' }[o.period]}</h2>
    <table class="report"><thead><tr><th>Period</th><th>Income</th><th>Expenses</th><th>Savings</th><th>Rate</th></tr></thead>
    <tbody>${rows.slice().reverse().map((x) => `<tr><td>${h(x.label)}</td><td>${money(x.income, 'income')}</td><td>${money(x.expense, 'expense')}</td><td>${money(x.savings, x.savings < 0 ? 'expense' : 'savings')}</td><td>${x.savingsRate === null ? '–' : Math.round(x.savingsRate * 100) + '%'}</td></tr>`).join('')}</tbody></table></section>` : ''}
  ${pdfCard()}
  <dialog class="sheet" id="a-sheet" aria-label="Analytics filters">
    <form data-form="analytics" method="dialog" data-from="${h(from)}" data-to="${h(to)}">
      <div class="sheet-head"><h2>${icon('filter', 20)} Filters & options</h2><button type="button" class="icon-btn" data-action="close-sheet" aria-label="Close">${icon('close', 18)}</button></div>
      <div class="sheet-body">
        <input type="hidden" name="view" value="${h(view)}"><input type="hidden" name="range" value="${h(o.rangeKey)}">
        <p class="hint" style="margin:0">Whose money and the quick date ranges are on the page itself. Pick custom dates here.</p>
        <div class="row2"><label class="field"><span>From</span><input type="date" name="from" value="${h(from)}"></label><label class="field"><span>To</span><input type="date" name="to" value="${h(to)}"></label></div>
        <fieldset class="seg"><legend>Group the bars by</legend>${[['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']].map(([k, l]) => `<label><input type="radio" name="period" value="${k}" ${o.period === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
        <fieldset class="seg"><legend>Categories show</legend><label><input type="radio" name="kind" value="expense" ${o.kind === 'expense' ? 'checked' : ''}><span>Spending</span></label><label><input type="radio" name="kind" value="income" ${o.kind === 'income' ? 'checked' : ''}><span>Income</span></label></fieldset>
        <label class="check"><input type="checkbox" name="compare" ${o.compare ? 'checked' : ''}> Compare with the period before</label>
        <fieldset class="checks"><legend>Charts to show</legend><div class="check-grid">${A_CHARTS.map(([k, l]) => `<label class="check"><input type="checkbox" name="show" value="${k}" ${show(k) ? 'checked' : ''}> ${h(l)}</label>`).join('')}</div></fieldset>
      </div>
      <div class="sheet-foot"><a class="btn" href="#/analytics">Reset</a><button class="btn primary" type="submit">Apply</button></div>
    </form>
  </dialog>`;
};
VIEWS.reports = VIEWS.analytics;

function pdfCard() {
  const d = data();
  const cur = periodOf(today(), 'month');
  const months = [];
  for (let i = 0, m = cur; i < 12; i++, m = previousPeriod(m, 'month')) months.push(m);
  const saved = new Map((d.reports || []).filter((r) => r.status === 'saved').map((r) => [r.id, r]));
  return `<section class="card"><h2>Monthly PDF report</h2>
    <p class="muted">Summary, people, categories, daily spending, goals, tips and every entry for the month.</p>
    <div class="row2"><label class="field"><span>Month</span><select id="pdf-month">${months.map((m) => `<option value="${m}">${h(periodLabel(m, 'month'))}${saved.has(m) ? ' · in Drive' : ''}</option>`).join('')}</select></label></div>
    <div class="actions"><button class="btn" data-action="pdf-download">Download PDF</button>${prefs.mode === 'drive' ? '<button class="btn primary" data-action="pdf-drive">Save PDF to Drive</button>' : ''}</div>
    <p class="hint">${prefs.mode === 'drive' ? (d.settings.autoMonthlyPdf === false ? 'Automatic monthly save is off (Settings).' : "Last month's report is saved to the shared Drive folder automatically on the first open of a new month.") : 'Demo mode: download only. With Google Drive, reports also save to the shared folder.'}</p>
  </section>`;
}

// ---------------- fuel and mileage ----------------
// Each person sees only their own vehicles here; entries still show either person's.
const activeVehicles = () => vehiclesFor(data(), state.profile || 'me').filter((v) => !v.hidden);
function fuelForm(t) {
  const d = data();
  const used = t && vehiclesOf(d).find((v) => v.id === t.fuel.vehicle);
  const list = used ? vehiclesFor(d, ownerOf(used)).filter((v) => !v.hidden || v === used) : activeVehicles();
  if (!list.length) return `<div class="page-head"><h1>Fuel</h1></div>
  <section class="card"><p class="empty">${icon('fuel', 22)} Add your vehicle to start logging fuel.</p>
    <a class="btn primary big" href="#/vehicles">Add vehicle</a></section>`;
  const pick = t ? t.fuel.vehicle : list.some((v) => v.id === prefs.vehicle) ? prefs.vehicle : list[0].id;
  const v = t || { payer: state.profile || 'me', accountId: '', scope: 'Personal', date: today(), note: '', paymentMethod: lastPayMethod() };
  return `
  ${t ? `<a class="back" href="#/tx/${encodeURIComponent(t.id)}">${icon('back', 18)} Back</a>` : ''}
  <div class="page-head"><h1>${t ? 'Edit fuel fill' : 'Fuel'}</h1></div>
  ${t ? '' : vehicleDues(d, today(), state.profile || 'me').map((x) => `<div class="banner ${x.late ? 'late' : 'warn'}">${h(x.v.name)}: ${h(x.text)}</div>`).join('')}
  <form class="easy fuel-form" data-form="fuel" ${t ? `data-id="${h(t.id)}" data-version="${t.version}"` : ''} novalidate>
    <input type="hidden" name="kind" value="expense"><input type="hidden" name="category" value="Petrol" data-touched="1">
    <fieldset class="veh"><legend class="sr">Vehicle</legend>${list.map((x) => `<label><input type="radio" name="vehicle" value="${h(x.id)}" ${x.id === pick ? 'checked' : ''}><span>${vehiclePic(x.type)}${h(x.name)}</span></label>`).join('')}</fieldset>
    <div class="fuel-cols"><div class="card form">
      <div class="row2 keep"><label class="field amount-field"><span>Fuel cost (₹)</span><input name="amount" inputmode="decimal" autocomplete="off" placeholder="0" value="${h(amountToInput(t?.amount))}"></label>
      <label class="field amount-field"><span>Meter (km)</span><input name="odo" inputmode="decimal" autocomplete="off" placeholder="0" value="${t ? t.fuel.odo : ''}"></label></div>
      <label class="field"><span>Price per litre (₹)</span><input name="rate" inputmode="decimal" autocomplete="off" placeholder="0" value="${h(amountToInput(t?.fuel.rate))}"></label>
      <label class="check"><input type="checkbox" name="full" ${!t || t.fuel.full ? 'checked' : ''}> Filled to full tank</label>
      <details class="more-fields"><summary><span><b>Date, person and account</b><small data-sum></small></span>${icon('chev', 18)}</summary>
        ${payFields(v)}<label class="field"><span>Note (optional)</span><input name="note" maxlength="200" value="${h(v.note)}" placeholder="e.g. pump name"></label></details>
      <p class="form-error" role="alert"></p>
      <button class="btn primary big" type="submit">${t ? 'Save changes' : 'Save fill'}</button>
    </div>${t ? '' : '<div id="fuel-side"></div>'}</div>
  </form>${t ? '' : `<a class="btn" href="#/vehicles">${icon('gear', 22)} Vehicles and WhatsApp number</a>`}`;
}
VIEWS.fuel = () => fuelForm(null);

// Price default and the numbers beside the form, for the vehicle that is picked.
function updateFuel(form, changed = false) {
  const d = data(), id = form.vehicle.value, st = fuelStats(d, id, periodOf(today(), 'month'));
  if (!form.dataset.id && (changed || !form.rate.value)) form.rate.value = amountToInput(st.last?.t.fuel.rate);
  const side = $('#fuel-side');
  if (!side) return;
  form.odo.placeholder = st.last ? formatKm(st.last.odo) : '0';
  const max = Math.max(1, ...st.rows.map((x) => x.kml));
  const spend = activeVehicles().map((v) => ({ label: v.name, amount: fuelStats(d, v.id, periodOf(today(), 'month')).month }));
  side.innerHTML = `<section class="card mileage"><small>Latest mileage</small><b>${st.latest ? h(formatKm(st.latest.kml)) : '–'} <span>km/L</span></b>
      <p>${st.latest ? `Average ${h(formatKm(st.avg))} km/L, ${h(R(Math.round(st.perKm)))} per km` : st.rows.some((x) => x.full) ? 'Fill to full once more to see the mileage.' : 'Save two full-tank fills to see the mileage.'}</p>
      ${st.latest?.drop ? `<p class="dc-note warn">${st.latest.drop}% below usual. Check tyre pressure and service.</p>` : ''}</section>
    ${st.rows.length ? `<section class="card"><h2>Fills</h2><div class="fills">${st.rows.slice(-12).reverse().map((x) => `<a href="#/tx/${encodeURIComponent(x.t.id)}"><span>${h(R(x.t.amount))}<small>${h(formatDate(x.t.date))} · ${h(formatKm(x.odo))} km</small></span><b>${x.kml ? h(formatKm(x.kml)) + ' km/L' : x.full ? 'First full tank' : 'Part fill'}</b>${x.kml ? `<i class="${x.drop ? 'low' : ''}" style="width:${(x.kml / max) * 100}%"></i>` : ''}</a>`).join('')}</div></section>` : ''}
    ${spend.some((x) => x.amount) ? `<section class="card"><h2>Fuel this month</h2>${hbars(spend)}</section>` : ''}`;
}

VIEWS.vehicles = () => {
  const list = activeVehicles();
  const about = (v) => [v.serviceKm ? `Service at ${formatKm(v.serviceKm)} km` : '', v.insurance ? `Insurance to ${formatDate(v.insurance)}` : '', v.puc ? `PUC to ${formatDate(v.puc)}` : ''].filter(Boolean).join(' · ') || 'No reminders set';
  const row = (v, i) => `<details class="veh-card" ${list.length ? '' : 'open'}><summary>${v.id ? vehiclePic(v.type) : `<i>${icon('plus', 22)}</i>`}<span><b>${v.id ? h(v.name) : 'Add vehicle'}</b>${v.id ? `<small>${h(about(v))}</small>` : ''}</span>${icon('chev', 18)}</summary><div><input type="hidden" name="id" value="${h(v.id)}">
    <div class="row2 keep"><label class="field"><span>Name</span><input name="name" maxlength="20" value="${h(v.name)}" ${v.id ? '' : 'placeholder="e.g. Scooter"'}></label>
    <label class="field"><span>Picture</span><select name="type">${Object.entries(VEHICLE_TYPES).map(([k, l]) => `<option value="${k}" ${v.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <label class="field"><span>Next service at (km)</span><input name="serviceKm" inputmode="numeric" value="${v.serviceKm || ''}" placeholder="Optional"></label>
    <div class="row2 keep"><label class="field"><span>Insurance ends</span><input type="date" name="insurance" value="${h(v.insurance || '')}"></label>
    <label class="field"><span>PUC ends</span><input type="date" name="puc" value="${h(v.puc || '')}"></label></div>
    ${v.id ? `<label class="check"><input type="checkbox" name="remove-${i}"> Remove this vehicle (its past fills stay)</label>` : ''}</div></details>`;
  return `<a class="back" href="#/fuel">${icon('back', 18)} Fuel</a><h1>${list.length ? 'Vehicles' : 'Add vehicle'}</h1>
  <form class="form narrow" data-form="vehicles" novalidate>
    ${list.length ? `<section class="card"><label class="field"><span>Your WhatsApp number (saved on this phone only)</span><input name="wa" type="tel" value="${h(prefs.wa || '')}" placeholder="10-digit mobile number"></label>
      <p class="hint">Fuel entries open in a chat with this number. Leave it blank to choose the chat each time.</p></section>` : ''}
    <p class="hint">The Fuel page reminds you 300 km before a service and 30 days before insurance or PUC (pollution certificate) ends.</p>
    ${list.map(row).join('')}${vehiclesFor(data(), state.profile || 'me').length < MAX_VEHICLES ? row({ id: '', name: '', type: 'bike' }, list.length) : ''}
    <p class="form-error" role="alert"></p><button class="btn primary big" type="submit">Save</button></form>`;
};

// Phone only: everything that is not on the bottom bar, once each.
// (Notifications = the bell, Settings = your picture, both in the top bar.)
VIEWS.more = () => {
  const group = (title, list) => `<h2 class="group">${h(title)}</h2>
  <nav class="rows">${list.map(([, href, ic, label, badge]) => `<a href="${href}"><i>${icon(ic, 22)}</i><span>${h(label)}</span>${badge ? `<em class="menu-badge">${badge > 99 ? '99+' : badge}</em>` : ''}${icon('chev', 20)}</a>`).join('')}</nav>`;
  return `<div class="welcome"><div><h1>More</h1></div></div>
  ${group('Money', moneyLinks(pendingGifts()).filter(([name]) => !QUICK.some((q) => q[0] === name)))}
  ${group('App', APP_LINKS)}`;
};

function syncCard() {
  const s = state.engine?.status;
  const mode = prefs.mode === 'cloud' ? 'Shared database (family passcode)' : prefs.mode === 'drive' ? 'Google Drive' : prefs.mode === 'demo' ? 'Demo' : 'not set up';
  return `<section class="card"><h2>Sync</h2>
  <p class="sync-line"><span class="sync-dot ${syncLabel().cls}"></span><strong>${h(syncLabel().text)}</strong></p>
  <p class="muted">The app syncs by itself while it is open. Last synced: ${h(s?.lastSynced ? formatDateTime(s.lastSynced, tz()) : 'never')} · ${h(mode)}</p>
  <div class="actions"><button class="btn" data-action="refresh">Sync now</button>${state.installPrompt ? '<button class="btn" data-action="install">Install app on this device</button>' : ''}</div></section>`;
}

VIEWS.notifications = (r) => {
  const d = data();
  const n = names();
  if (!state.profile) return `<section class="card">Choose who you are first. <a href="#/whoami">Choose</a></section>`;
  const all = r.q.get('all') === '1';
  const read = new Set(d.reads[state.profile]);
  const list = all ? d.events.slice().sort((a, b) => (a.at < b.at ? 1 : -1)) : notificationsFor(d, state.profile);
  const unread = unreadFor(d, state.profile);
  return `<h1>Notifications</h1>
  <div class="tabs"><a class="tab ${all ? '' : 'active'}" href="#/notifications">For you${unread.length ? ` (${unread.length})` : ''}</a><a class="tab ${all ? 'active' : ''}" href="#/notifications?all=1">All activity</a></div>
  ${unread.length && !all ? '<button class="btn" data-action="read-all">Mark all as read</button>' : ''}
  <div class="card notif-list">
  ${list.length ? list.slice(0, 200).map((e) => {
    const f = formatEvent(e, { names: n, timeZone: tz() });
    const isUnread = !all && !read.has(e.id);
    const href = f.url ? '#' + f.url.replace(/^\/?#/, '') : `#/tx/${encodeURIComponent(e.txId)}?evt=${encodeURIComponent(e.id)}`;
    return `<a class="notif ${isUnread ? 'unread' : ''}" href="${h(href)}">${mascot(e.actor, 34)}<span><strong>${h(f.title)}</strong><small>${h(f.body.replace(/ · added .*$/, ''))}</small></span>${isUnread ? '<i class="dot" aria-label="unread"></i>' : ''}</a>`;
  }).join('') : `<p class="empty">${mascot('together', 40)} No notifications yet. When ${h(n[otherOf(state.profile)])} records a payment it shows up here.</p>`}
  </div>`;
};

VIEWS.accounts = () => {
  const d = data();
  const n = names();
  const bal = accountBalances(d);
  return `<h1>Accounts</h1>
  ${['me', 'brijesh', 'together'].map((o) => `<section class="card"><h2>${mascot(o, 28)} ${h(o === 'together' ? 'Together' : n[o])}</h2>
    ${d.accounts.filter((a) => a.owner === o).map((a) => {
      const short = o !== 'together' && a.name.startsWith(n[o] + ' - ') ? a.name.slice(n[o].length + 3) : a.name;
      const kind = [short.toLowerCase().includes(a.type) ? '' : a.type[0].toUpperCase() + a.type.slice(1), a.archived ? 'Archived' : ''].filter(Boolean).join(' · ');
      return `<a class="bal-row link-row ${a.archived ? 'muted' : ''}" href="#/account/${encodeURIComponent(a.id)}"><i>${icon({ cash: 'cash', savings: 'target', bank: 'phone' }[a.type] || 'wallet', 20)}</i><span>${h(short)}${kind ? `<small>${h(kind)}</small>` : ''}</span>${money(bal.get(a.id) || 0, (bal.get(a.id) || 0) < 0 ? 'expense' : '')}</a>`;
    }).join('') || '<p class="muted">No accounts.</p>'}
  </section>`).join('')}
  <a class="btn primary" href="#/account/new">Add account</a>
  <p class="hint">Balances = opening balance + income − expenses ± transfers and settle-up payments.</p>`;
};

VIEWS.account = (r) => {
  const d = data();
  const n = names();
  const a = r.id === 'new' ? { id: '', name: '', owner: state.profile || 'me', type: 'bank', openingBalance: 0, archived: false } : d.accounts.find((x) => x.id === r.id);
  if (!a) return '<section class="card">Account not found.</section>';
  return `<a class="back" href="#/accounts">${icon('back', 18)} Accounts</a><h1>${a.id ? 'Edit account' : 'New account'}</h1>
  <form class="card form" data-form="account" data-id="${h(a.id)}">
    <label class="field"><span>Name</span><input name="name" maxlength="40" value="${h(a.name)}" required></label>
    <label class="field"><span>Owner</span><select name="owner">${OWNERS.map((o) => `<option value="${o}" ${a.owner === o ? 'selected' : ''}>${h(o === 'together' ? 'Together' : n[o])}</option>`).join('')}</select></label>
    <label class="field"><span>Type</span><select name="type">${ACCOUNT_TYPES.map((t) => `<option ${a.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    ${a.openings ? '<p class="hint">The opening balance of this account is set by month, from the month card on Home.</p>' : ''}
    <label class="field" ${a.openings ? 'hidden' : ''}><span>Opening balance (₹)</span><input name="openingBalance" inputmode="decimal" value="${h(a.openingBalance < 0 ? '-' + amountToInput(-a.openingBalance) : amountToInput(a.openingBalance) || '0')}"></label>
    ${a.id ? `<label class="check"><input type="checkbox" name="archived" ${a.archived ? 'checked' : ''}> Archived (hide from new entries)</label>` : ''}
    <p class="hint">Do not enter account numbers here. A name like "HDFC salary" is enough.</p>
    <button class="btn primary" type="submit">Save account</button>
  </form>`;
};

VIEWS.goals = () => {
  const d = data();
  const bal = accountBalances(d);
  const goals = d.goals.filter((g) => !g.deleted);
  return `<h1>Savings goals</h1>
  <section class="card">${goals.length ? goals.map((g) => goalBlock(g, bal)).join('') : `<p class="empty">${icon('target', 22)} No goals yet.</p>`}</section>
  <a class="btn primary" href="#/goal/new">Add goal</a>
  <p class="hint">Progress is the current balance of the linked accounts. Milestones light up at 25%, 50%, 75% and 100%.</p>`;
};

VIEWS.goal = (r) => {
  const d = data();
  const n = names();
  const g = r.id === 'new' ? { id: '', name: '', owner: state.profile || 'me', target: null, accountIds: d.accounts.filter((a) => a.type === 'savings' && a.owner === (state.profile || 'me')).map((a) => a.id) } : d.goals.find((x) => x.id === r.id);
  if (!g) return '<section class="card">Goal not found.</section>';
  const plan = g.id ? goalPlan(g, d, accountBalances(d), today()) : null;
  return `<a class="back" href="#/goals">${icon('back', 18)} Goals</a><h1>${g.id ? h(g.name) : 'New goal'}</h1>
  ${plan ? `<section class="card plan">
    ${goalBlockInner(g, accountBalances(d), plan)}
    <h2>How to make it possible</h2>
    <ul class="plan-list">${plan.lines.map((l) => `<li>${h(l)}</li>`).join('')}</ul>
    ${plan.cuts.length ? `<div class="cuts">${plan.cuts.map((x) => `<div class="cut"><span>${h(x.category)}</span><small>usually ${h(formatINR(x.usual))}</small><b>-${h(formatINR(x.cut))}/mo</b></div>`).join('')}</div>` : ''}
  </section>` : ''}
  <form class="card form" data-form="goal" data-id="${h(g.id)}">
    <label class="field"><span>Name</span><input name="name" maxlength="40" value="${h(g.name)}" placeholder="e.g. Emergency fund" required></label>
    <label class="field"><span>Whose goal</span><select name="owner">${OWNERS.map((o) => `<option value="${o}" ${g.owner === o ? 'selected' : ''}>${h(o === 'together' ? 'Together' : n[o])}</option>`).join('')}</select></label>
    <div class="row2"><label class="field"><span>Target (₹)</span><input name="target" inputmode="decimal" value="${h(amountToInput(g.target))}" required></label>
    <label class="field"><span>Reach it by (optional)</span><input type="month" name="targetMonth" min="${today().slice(0, 7)}" value="${h(g.targetMonth || '')}"></label></div>
    <fieldset class="checks"><legend>Accounts that hold this saving</legend>
      ${d.accounts.filter((a) => !a.archived).map((a) => `<label class="check"><input type="checkbox" name="accountIds" value="${h(a.id)}" ${g.accountIds.includes(a.id) ? 'checked' : ''}> ${h(a.name)}</label>`).join('')}
    </fieldset>
    <div class="actions"><button class="btn primary" type="submit">Save goal</button>${g.id ? '<button class="btn danger" type="button" data-action="delete-goal">Delete goal</button>' : ''}</div>
  </form>`;
};

VIEWS.settings = () => {
  const d = data();
  const n = names();
  const sup = push.pushSupport();
  const plan = push.permissionPlan(sup, { askedBefore: push.askedBefore() });
  const reasons = {
    denied: 'Notifications are blocked for this site. To turn them on, open the browser site settings (lock icon next to the address) and allow notifications. In-app alerts still work.',
    unsupported: 'This browser does not support push notifications. In-app alerts still work.',
    'install-first': 'On iPhone, first add the app to the Home Screen (Share > Add to Home Screen), open it from there, then turn on alerts here.',
    granted: 'Notifications are allowed on this device.',
    'not-asked': 'Turn on alerts to hear about new payments even when the app is closed.',
  };
  const backendNote = prefs.mode === 'demo' ? 'Demo mode has no push server. Alerts show while the other tab is open.' :
    state.pushBackend === false ? 'No push server is set up, so alerts only appear when the app is open or next refreshed (checked every ' + cfg.pollSeconds + ' seconds while open). They are not guaranteed instant.' :
    state.pushBackend ? 'Push server connected.' : 'Checking push server…';
  return `<h1>Settings</h1>
  <section class="card"><h2>You</h2>
    <p class="who-line">${state.profile ? mascot(state.profile, 40) : ''} You are <strong>${h(state.profile ? n[state.profile] : 'not chosen')}</strong>${prefs.mode === 'drive' && sessionStorage.getItem('mb-email') ? ` · ${h(sessionStorage.getItem('mb-email'))}` : ''}</p>
    ${prefs.mode === 'demo' ? `<div class="actions"><button class="btn" data-action="demo-as" data-as="me">Be ${h(n.me)}</button><button class="btn" data-action="demo-as" data-as="brijesh">Be ${h(n.brijesh)}</button></div>` : prefs.mode === 'cloud' ? `<p class="muted">This device is locked to ${h(state.profile ? n[state.profile] : 'one person')}. Only the right PIN opens each person's account. To use the other person here, disconnect this device, then connect with their PIN.</p><div class="actions"><button class="btn danger" data-action="disconnect">Disconnect this device</button></div>` : '<a href="#/whoami">Change who I am</a>'}
  </section>
  <section class="card"><h2>Appearance (this device)</h2>
    <div class="tabs">${[['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as device']].map(([k, l]) => `<button type="button" class="tab ${(prefs.theme || 'system') === k ? 'active' : ''}" data-action="set-theme" data-theme="${k}">${l}</button>`).join('')}</div>
    <p class="hint">Currency: Indian Rupee (₹).</p>
  </section>
  ${syncCard()}
  ${d ? `<form class="card form" data-form="names"><h2>Names${prefs.mode !== 'drive' ? ' and emails' : ''}</h2>
    <div class="row2"><label class="field"><span>Profile 1</span><input name="me" maxlength="30" value="${h(d.profiles.me.name)}"></label>
    <label class="field"><span>Profile 2</span><input name="brijesh" maxlength="30" value="${h(d.profiles.brijesh.name)}"></label></div>
    ${prefs.mode !== 'drive' ? `<div class="row2"><label class="field"><span>${h(d.profiles.me.name)}'s email for alerts</span><input name="meEmail" type="email" maxlength="120" value="${h(d.profiles.me.email || '')}" placeholder="Optional"></label>
    <label class="field"><span>${h(d.profiles.brijesh.name)}'s email for alerts</span><input name="brijeshEmail" type="email" maxlength="120" value="${h(d.profiles.brijesh.email || '')}" placeholder="Optional"></label></div>` : ''}
    ${state.profile ? `<label class="field"><span>Your UPI ID, so ${h(names()[otherOf(state.profile)])} can pay you back</span><input name="upi" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false" value="${h(d.profiles[state.profile].upi || '')}" placeholder="name@okhdfcbank"></label>` : ''}
    <button class="btn" type="submit">Save</button></form>` : ''}
  <section class="card"><h2>Notifications on this device</h2>
    <p>${h(reasons[plan.reason] || '')}</p>
    <p class="muted">${h(backendNote)}</p>
    <div class="actions">
      ${plan.reason !== 'denied' && sup.supported ? `<button class="btn primary" data-action="push-on">${plan.reason === 'granted' ? 'Re-connect alerts' : 'Turn on alerts'}</button>` : ''}
      ${sup.supported && Notification.permission === 'granted' ? '<button class="btn" data-action="push-off">Turn off push on this device</button>' : ''}
      <button class="btn" data-action="push-test">Send a test notification</button>
    </div>
  </section>
  ${d ? `<form class="card form" data-form="rules"><h2>Alert rules (shared by both of you)</h2>
    <label class="check"><input type="checkbox" name="notifyOnEdit" ${d.settings.notifyOnEdit ? 'checked' : ''}> Alert the other person when an entry is edited</label>
    <label class="check"><input type="checkbox" name="notifyOnDelete" ${d.settings.notifyOnDelete ? 'checked' : ''}> Alert the other person when an entry is deleted</label>
    <label class="check"><input type="checkbox" name="suppressInternalTransfers" ${d.settings.suppressInternalTransfers ? 'checked' : ''}> No alerts for transfers between one person's own accounts</label>
    <label class="check"><input type="checkbox" name="notifySelf" ${d.settings.notifySelf ? 'checked' : ''}> Also alert the person who added it</label>
    <label class="field"><span>Expense categories (one per line)</span><textarea name="expenseCategories" rows="5">${h(d.settings.expenseCategories.join('\n'))}</textarea></label>
    <label class="field"><span>Income categories (one per line)</span><textarea name="incomeCategories" rows="4">${h(d.settings.incomeCategories.join('\n'))}</textarea></label>
    <button class="btn" type="submit">Save rules</button></form>` : ''}
  ${d ? `<form class="card form" data-form="reminders"><h2>Reminders, email and reports (shared)</h2>
    <label class="check"><input type="checkbox" name="nightlyReminder" ${d.settings.nightlyReminder !== false ? 'checked' : ''}> 9 pm reminder to add the day's expenses</label>
    <label class="check"><input type="checkbox" name="missedDayAlerts" ${d.settings.missedDayAlerts !== false ? 'checked' : ''}> 9 am alert to the other person if someone did not close yesterday</label>
    <label class="check"><input type="checkbox" name="emailAlerts" ${d.settings.emailAlerts !== false ? 'checked' : ''}> Also email the other person about new entries and missed days</label>
    <label class="check"><input type="checkbox" name="nightlyEmail" ${d.settings.nightlyEmail ? 'checked' : ''}> Also send the 9 pm reminder by email</label>
    <label class="check"><input type="checkbox" name="autoMonthlyPdf" ${d.settings.autoMonthlyPdf !== false ? 'checked' : ''}> Save last month's PDF report to Google Drive automatically</label>
    <p class="muted">${prefs.mode === 'demo' ? 'Demo mode has no server, so scheduled reminders and email do not run. The evening reminder on Home and Done for today still work.' : state.pushBackend ? (state.pushEmail ? 'Server connected. Email is set up.' : 'Server connected. Email is not set up on the server, so only push alerts are sent.') : 'No server set up: scheduled reminders and email need the server set up (see README).'}</p>
    <button class="btn" type="submit">Save reminders</button></form>` : ''}
  ${prefs.mode === 'demo' ? `<section class="card"><h2>Demo tools</h2>
    <label class="check"><input type="checkbox" data-action="demo-offline" ${state.adapter?.offline ? 'checked' : ''}> Simulate no internet (to test the saved-copy view)</label>
    <div class="actions"><button class="btn danger" data-action="demo-reset">Reset demo data</button></div></section>` : ''}
  <p class="app-version">Money Buddies · version ${APP_VERSION}</p>`;
};

VIEWS.data = () => {
  return `<h1>Backup</h1>
  <section class="card"><h2>Export and import</h2>
    <p>Download the full shared data as a JSON file, or restore from one. The spreadsheet (CSV) has every transaction.</p>
    <div class="actions"><button class="btn" data-action="export">Download JSON backup</button><button class="btn" data-action="csv-export">${icon('save', 18)} Download spreadsheet (CSV)</button>
    <label class="btn file-btn">Import / restore JSON<input type="file" accept="application/json,.json" data-action="import" hidden></label></div>
    <p class="hint">Restoring replaces the shared data for both people. Download a backup first.</p>
  </section>
  <section class="card"><h2>Backups on this device</h2><div id="local-backups"><p class="muted">Loading…</p></div></section>
  ${serverMode() ? `<section class="card"><h2>${prefs.mode === 'cloud' ? 'Daily server backups' : 'Google Drive version history'}</h2><p>${prefs.mode === 'cloud' ? 'The server keeps a copy of the shared data from the start of each day, for the last 30 days.' : 'Google Drive keeps earlier versions of the shared file.'}</p>
    <button class="btn" data-action="drive-versions">${prefs.mode === 'cloud' ? 'Show backups' : 'Show Drive versions'}</button><div id="drive-versions"></div></section>` : ''}`;
};

VIEWS.whoami = () => {
  const d = data();
  const n = names();
  const email = sessionStorage.getItem('mb-email') || '';
  return `<section class="card center"><h1>Which person are you?</h1>
  <p class="muted">${prefs.mode === 'cloud' ? 'Pick who uses this phone, so alerts go to the right person.' : `${email ? `Signed in as ${h(email)}. ` : ''}This links your Google account to one profile, so alerts go to the right person.`}</p>
  <div class="who-pick">${['me', 'brijesh'].map((p) => {
    const taken = prefs.mode === 'drive' && d && d.profiles[p].email && d.profiles[p].email !== email;
    return `<button class="who-btn ${p}" data-action="claim" data-as="${p}" ${taken ? 'disabled' : ''}>${mascot(p, 64)}<strong>${h(n[p])}</strong>${taken ? `<small>Linked to ${h(d.profiles[p].email)}</small>` : ''}</button>`;
  }).join('')}</div></section>`;
};

function cloudCard() {
  if (prefs.mode === 'cloud' && !state.needsAuth) return '';
  if (state.cloudAvailable === false && prefs.mode !== 'cloud' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return '';
  if (state.cloudAvailable === false && prefs.mode !== 'cloud') return `<section class="card"><h2>Shared data (free database)</h2><p class="muted">The site's database is not switched on yet. Add <code>FAMILY_PASSCODE</code> in Vercel (see README), then reload.</p></section>`;
  if (state.cloudAvailable === undefined && prefs.mode !== 'cloud') return '<section class="card"><h2>Sign in</h2><p class="muted">Connecting…</p></section>';
  const locked = prefs.mode === 'cloud' ? (familyPass.who() || prefs.profile) : '';
  const as = locked || prefs.profile || 'me';
  const unlock = !!locked;
  return `<section class="card"><h2>${unlock ? `Unlock as ${h(names()[locked])}` : 'Sign in'}</h2>
    <p class="muted">${unlock ? `This device belongs to ${h(names()[locked])}. Enter the family passcode and ${h(names()[locked])}'s PIN.` : 'Both of you use the same family passcode. Each of you also picks your own PIN the first time you connect. Only your PIN opens your account, so nobody can use the app as you. The data is kept privately on this site, and each phone keeps a copy so it opens fast.'}</p>
    <form class="form" data-form="cloud" novalidate>
      <label class="field"><span>Family passcode</span><input name="pass" type="password" autocomplete="current-password" required></label>
      ${unlock ? '' : `<fieldset class="seg"><legend>I am</legend>${['me', 'brijesh'].map((p) => `<label class="${p}"><input type="radio" name="as" value="${p}" ${as === p ? 'checked' : ''}><span>${mascot(p, 22)} ${h(names()[p])}</span></label>`).join('')}</fieldset>`}
      <label class="field"><span>${unlock ? 'Your PIN' : 'Your PIN (4 to 8 digits). First time: choose one and remember it'}</span><input name="pin" type="password" inputmode="numeric" pattern="[0-9]*" minlength="4" maxlength="8" autocomplete="off" required></label>
      ${unlock ? '' : `<div class="row2"><label class="field"><span>Your email for alerts (optional)</span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
      <label class="field"><span>Partner's email for alerts (optional)</span><input name="partner" type="email" maxlength="120"></label></div>`}
      <p class="form-error" role="alert"></p>
      <button class="btn primary" type="submit">${unlock ? 'Unlock' : 'Connect'}</button>
      ${unlock ? '<button class="btn" type="button" data-action="disconnect">Not you? Disconnect this device</button>' : ''}
    </form></section>`;
}

VIEWS.setup = () => {
  const configured = auth.googleConfigured(cfg);
  const signedIn = auth.hasValidToken();
  const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const showDemo = local || prefs.mode === 'demo';
  const showDrive = configured || prefs.mode === 'drive';
  return `<div class="auth"><aside class="auth-brand">
    <div class="auth-logo">${logo(44)}<span>Money Buddies</span></div>
    <div class="auth-copy"><h1>Your shared money, in one place.</h1>
    <ul><li>${icon('check', 18)} Every expense and income for both of you</li><li>${icon('check', 18)} Monthly budget, fuel and settle up</li><li>${icon('check', 18)} Private: passcode and a PIN for each person</li></ul></div>
    <small class="auth-foot">Version ${APP_VERSION}</small></aside>
  <div class="auth-main">
  ${cloudCard()}
  ${prefs.mode ? `<section class="card"><h2>Current connection</h2><p>${prefs.mode === 'cloud' ? 'Shared database on this site, unlocked with the family passcode.' : prefs.mode === 'drive' ? `Google Drive file <code>${h(prefs.fileId || '')}</code>` : 'Demo mode (this browser only)'}</p>
    ${prefs.mode === 'drive' ? `<form class="form" data-form="share"><label class="field"><span>Share the folder with (Google email)</span><input name="email" type="email" placeholder="partner@gmail.com" required></label><button class="btn" type="submit">Share</button></form>` : ''}
    <div class="actions"><button class="btn danger" data-action="disconnect">Disconnect this device</button></div></section>` : ''}
  ${showDemo ? `<section class="card"><h2>Try the demo</h2><p class="muted">Sample data that stays in this browser only. Nothing is shared.</p>
    <div class="actions">${['me', 'brijesh'].map((p) => `<button class="btn ${p === 'me' ? 'primary' : ''}" data-action="start-demo" data-as="${p}">${mascot(p, 22)} Continue as ${h(names()[p])}</button>`).join('')}</div></section>` : ''}
  ${showDrive ? `<section class="card"><h2>Or use Google Drive</h2>
    ${!configured ? '<p class="warn-text">Google sign-in is not configured yet. Add your OAuth client ID, API key and project number to <code>config.js</code> (see README).</p>' : `
    ${signedIn ? '<p class="ok-text">Signed in to Google.</p>' : '<button class="btn primary" data-action="signin-setup">Sign in with Google</button>'}
    ${signedIn ? `
      <h3>First person (do once)</h3>
      <form class="form" data-form="create">
        <fieldset class="seg"><legend>I am</legend><label class="me"><input type="radio" name="as" value="me" checked><span>${mascot('me', 22)} Koshika</span></label><label class="brijesh"><input type="radio" name="as" value="brijesh"><span>${mascot('brijesh', 22)} Brijesh</span></label></fieldset>
        <label class="field"><span>Partner's Google email (to share the folder)</span><input name="partner" type="email" placeholder="partner@gmail.com"></label>
        <button class="btn primary" type="submit">Create shared folder and file</button>
      </form>
      <h3>Second person</h3>
      <p>Open the email from Google Drive to accept the share, then:</p>
      <button class="btn" data-action="pick-file">Open the file shared with me</button>` : ''}`}
    <p class="hint">The app asks only for access to files it creates or that you pick (drive.file). Both people sign in with their own Google accounts.</p>
  </section>` : ''}</div></div>`;
};

VIEWS.help = () => `<h1>Help</h1>
  <section class="card"><h2>Install on Android</h2><ol><li>Open the site in Chrome.</li><li>Tap the menu (three dots) and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li><li>Open Money Buddies from the new icon. It opens full screen.</li></ol></section>
  <section class="card"><h2>Install on iPhone</h2><ol><li>Open the site in Safari.</li><li>Tap Share, then <strong>Add to Home Screen</strong>.</li><li>Open it from the Home Screen. Push alerts on iPhone need iOS 16.4 or later and only work from the Home Screen app.</li></ol></section>
  <section class="card"><h2>How sharing works</h2><p>Both of you read and write one JSON file in a shared Google Drive folder. Each phone keeps a saved copy so the app opens fast. When the copy is not fresh, the app says so at the top.</p>
  <p>When one of you saves a payment, the other gets an in-app notification (badge and list). If alerts are turned on and the push server is set up, they also get a phone notification even when the app is closed.</p></section>`;

// ---------------- settle up: who owes whom for Shared and Home costs ----------------
// UPI deep link: opens GPay, PhonePe, Paytm or any UPI app on a phone. The app
// is never told whether the payment went through, so the payer confirms it.
function upiLink(to, amount, note) {
  const p = data().profiles[to];
  const q = new URLSearchParams({ pa: p.upi, pn: p.name, am: (amount / 100).toFixed(2), cu: 'INR', tn: note.slice(0, 50) });
  return 'upi://pay?' + q.toString().replace(/\+/g, '%20');
}
function settleLine(b, n, me) {
  if (!b.owes) return 'All settled. Nobody owes anything.';
  if (b.owes === me) return `You owe ${n[b.owedTo]} ${R(b.amount)}`;
  return `${n[b.owes]} owes you ${R(b.amount)}`;
}
VIEWS.settle = () => {
  const d = data(); const me = state.profile;
  if (!me) return `<section class="card">Choose who you are first.</section>`;
  const n = names(); const other = otherOf(me);
  const b = sharedBalance(d);
  const iOwe = b.owes === me;
  const payee = iOwe ? d.profiles[other] : null;
  const month = periodLabel(periodOf(today(), 'month'), 'month');
  const note = `Money Buddies settle-up ${month}`;
  const isPhone = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const list = (d.settlements || []).filter((s) => !s.deleted).sort((x, y) => (x.date < y.date ? 1 : x.date > y.date ? -1 : x.createdAt < y.createdAt ? 1 : -1));
  const payBlock = !iOwe ? '' : payee.upi
    ? `<div class="pay-box"><p>Pay <b>${h(R(b.amount))}</b> to <b>${h(payee.name)}</b> · UPI ID <code>${h(payee.upi)}</code></p>
        <div class="actions"><a class="btn primary" href="${h(upiLink(other, b.amount, note))}" data-upi>Pay ${h(R(b.amount))} by UPI</a>
        <button class="btn" type="button" data-action="copy-upi" data-upi="${h(payee.upi)}">Copy UPI ID</button></div>
        <p class="hint">${isPhone ? 'This opens your UPI app (GPay, PhonePe, Paytm…) with the amount filled in. Confirm there with your UPI PIN, then come back and press <b>I paid</b> below.' : 'UPI apps open from a phone. On this computer, copy the UPI ID and pay from your phone, then record it below.'}
        The app is not told whether the payment went through, so nothing is recorded until you press I paid.</p></div>`
    : `<p class="warn-text">${h(payee.name)} has not added a UPI ID yet. Ask them to add it in Settings, or pay another way and record it below.</p>`;
  const from = iOwe ? me : b.owes ? other : me;
  const own = (who) => d.accounts.filter((a) => a.owner === who && !a.archived);
  const accName = (id) => d.accounts.find((a) => a.id === id)?.name || '?';
  const lastAcc = (who) => { const s = list.find((x) => x.accountId); return s && (s.from === who ? s.accountId : s.toAccountId); };
  const accPick = (who) => `<label class="field"><span>${h(n[who])}'s account</span><select name="acc-${who}">${own(who).map((a) => `<option value="${h(a.id)}" ${a.id === lastAcc(who) ? 'selected' : ''}>${h(a.name)}</option>`).join('')}</select></label>`;
  return `<h1>Settle up</h1>
  <section class="card settle-card ${iOwe ? 'owe' : b.owes ? 'owed' : 'even'}">
    <p class="settle-big">${b.owes ? mascot(b.owes, 32) : ''}<b>${h(settleLine(b, n, me))}</b></p>
    ${b.sharedTotal || b.settled.me || b.settled.brijesh ? `<div class="settle-math">
      <span>Shared &amp; Home costs</span><b>${h(R(b.sharedTotal))}</b>
      <span>Half each</span><b>${h(R(Math.round(b.sharedTotal / 2)))}</b>
      <span>${h(n.me)} paid</span><b>${h(R(b.paid.me))}</b>
      <span>${h(n.brijesh)} paid</span><b>${h(R(b.paid.brijesh))}</b>
      ${b.settled.me || b.settled.brijesh ? `<span>Paid back so far</span><b>${h(n.me)} ${h(R(b.settled.me))} · ${h(n.brijesh)} ${h(R(b.settled.brijesh))}</b>` : ''}
    </div>` : ''}
    <p class="hint">Costs paid from a joint account (like Home fund) are not counted, because they are already shared.</p>
    ${payBlock}
  </section>
  <form class="card form" data-form="settle" novalidate><h2>${iOwe ? 'I paid' : b.owes ? `${h(n[other])} paid me` : 'Record a payment'}</h2>
    <fieldset class="seg"><legend>Who paid</legend>${['me', 'brijesh'].map((p) => `<label class="${p}"><input type="radio" name="from" value="${p}" ${from === p ? 'checked' : ''}><span>${mascot(p, 22)} ${h(n[p])} paid ${h(n[otherOf(p)])}</span></label>`).join('')}</fieldset>
    <div class="row2"><label class="field"><span>Amount (₹)</span><input name="amount" inputmode="decimal" value="${b.amount ? h(amountToInput(b.amount)) : ''}" required></label>
    <label class="field"><span>Date paid</span><input type="date" name="date" value="${h(today())}" max="2100-12-31" required></label></div>
    ${own('me').length && own('brijesh').length ? `<div class="row2">${accPick('me')}${accPick('brijesh')}</div>
    <p class="hint">The money moves between these two accounts. It is not counted as an expense or income, so do not add a Transfer for it too.</p>` : ''}
    <div class="row2"><label class="field"><span>Paid by</span><select name="method">${PAYMENT_METHODS.map((m) => `<option ${m === 'UPI' ? 'selected' : ''}>${h(m)}</option>`).join('')}</select></label>
    <label class="field"><span>UPI reference (optional)</span><input name="ref" maxlength="40" inputmode="numeric" placeholder="12-digit UTR from your UPI app"></label></div>
    <label class="field"><span>Note (optional)</span><input name="note" maxlength="120" value="${h(note)}"></label>
    <p class="form-error" role="alert"></p>
    <button class="btn primary" type="submit">Record payment</button></form>
  <section class="card"><h2>Payments so far</h2>
    ${list.length ? `<div class="settle-list">${list.map((s) => `<div class="settle-row">${mascot(s.from, 26)}<div><b>${h(n[s.from])} paid ${h(n[s.to])} ${h(R(s.amount))}</b><small>${h(formatDate(s.date))} · ${h(s.method)}${s.ref ? ` · ref ${h(s.ref)}` : ''}${s.accountId ? ` · ${h(accName(s.accountId))} → ${h(accName(s.toAccountId))}` : ''}${s.note ? ` · ${h(s.note)}` : ''} · recorded by ${h(n[s.createdBy] || '')}</small></div>
      <button class="btn small" data-action="settle-undo" data-id="${h(s.id)}">Remove</button></div>`).join('')}</div>` : '<p class="empty">No payments recorded yet.</p>'}</section>`;
};

// ---------------- monthly budget ----------------
VIEWS.budgets = (r) => {
  const n = names();
  const view = VIEWS_ALL.includes(r.q.get('owner')) ? r.q.get('owner') : (state.profile || 'all');
  const plan = planFor(view);
  const month = periodOf(today(), 'month');
  const dayNum = Number(today().slice(8));
  const canEdit = view !== 'all' && (view === state.profile || view === 'together');
  const whose = view === 'all' ? 'Everyone' : view === 'together' ? 'Together' : view === state.profile ? 'Your' : `${n[view]}'s`;
  const paceNote = plan.planned ? (() => {
    const share = Math.round((plan.planned * dayNum) / daysIn(month));
    const diff = share - plan.spent;
    return `${diff >= 0 ? `${R(diff)} under` : `${R(-diff)} over`} where you would expect to be by day ${dayNum}.`;
  })() : '';
  return `
  <div class="welcome"><div><h1>Monthly budget</h1><p>Decide how much of the month goes to food, travel, rent and everything else.</p></div>
    <div class="actions">${canEdit && plan.set ? `<a class="btn primary" href="#/budget/${view}">${icon('edit', 18)} Edit budget</a>` : ''}</div></div>
  ${viewSwitch(view, (v) => `#/budgets?owner=${v}`)}
  ${!plan.set && (view === 'me' || view === 'brijesh') && jobsFor(view).length ? `<section class="card">${jobsBlock(view)}</section>` : ''}
  ${!plan.set ? `<section class="card"><p class="empty">${icon('gauge', 22)} ${h(whose)} monthly budget is not set yet.</p>
      ${canEdit ? `<div class="actions"><a class="btn primary" href="#/budget/${view}">Set the budget</a></div>` : view === 'all' ? '<p class="hint">Everyone adds up all three plans. Choose You, your partner or Together.</p>' : `<p class="hint">${h(n[view])} sets their own budget.</p>`}</section>` : `
  <div class="row-b">
    <section class="card"><div class="card-head"><h2>${h(whose)} plan · ${h(periodLabel(month, 'month'))}</h2><span class="chip st-on-track">${daysIn(month) - dayNum} days left</span></div>
      <div class="split-head"><b>${h(R(plan.planned))}</b><span>split across ${plan.rows.length} ${plan.rows.length === 1 ? 'category' : 'categories'}${plan.unsplit ? ` · ${h(R(plan.unsplit))} not split (savings)` : ''}</span></div>
      ${plan.rows.length ? splitBar(plan.rows) : ''}${splitAlerts(plan)}
      ${plan.rows.length ? splitTable(plan.rows) : '<p class="hint">Only a total is set.</p>'}</section>
    <div>
      <section class="card"><h2>This month so far</h2>
        <div class="stat-row" style="grid-template-columns:1fr 1fr"><div class="stat"><small>Spent</small><b class="expense">${h(R(plan.spent))}</b></div><div class="stat"><small>${plan.left >= 0 ? 'Left' : 'Over'}</small><b class="${plan.left >= 0 ? 'savings' : 'expense'}">${h(R(Math.abs(plan.left)))}</b></div></div>
        <div class="kpi-bar"><i class="${levelOf(plan.planned ? plan.spent / plan.planned : 0)}" style="width:${Math.min(100, plan.planned ? (plan.spent / plan.planned) * 100 : 0)}%"></i></div>
        <p class="hint" style="margin-top:10px">${h(paceNote)}</p>
        ${(() => { const other = [...plan.spentBy.entries()].filter(([c]) => !plan.rows.some((x) => x.category === c)); return other.length ? `<p class="hint" style="margin-top:8px">Spent outside the budget: ${h(other.map(([c, a]) => `${c} ${R(a)}`).join(', '))}.</p>` : ''; })()}
      </section>
      ${view === 'me' || view === 'brijesh' ? (jobsFor(view).length ? `<section class="card">${jobsBlock(view)}</section>` : '') : ''}
      ${view === 'together' ? `<section class="card"><h2>Who looks after what</h2>${['me', 'brijesh'].map((p) => jobsBlock(p, { link: false })).join('') || '<p class="hint">Nobody is set yet, so every category is shared by both of you.</p>'}${canEdit ? `<div class="actions"><a class="btn small" href="#/budget/together">Change who looks after what</a></div>` : ''}</section>` : ''}
      <section class="card"><h2>How it works</h2><ul class="plan-list">
        <li>The budget repeats every month until you change it.</li>
        <li>You get an alert when a category reaches 80% and when it goes over.</li>
        <li>Money you do not split counts as savings.</li>
        <li>Put an amount in Gifts to set money aside for your partner.</li>
        <li>In the Together budget, choose who looks after each category this month, like Food for one of you and Travel for the other.</li></ul></section>
    </div>
  </div>`}`;
};

VIEWS.budget = (r) => {
  const d = data();
  const n = names();
  const owner = OWNERS.includes(r.id) ? r.id : (state.profile || 'me');
  if (owner !== state.profile && owner !== 'together') return `<section class="card center"><h2>${h(n[owner])} sets their own budget</h2><a class="btn" href="#/budgets?owner=${owner}">Back</a></section>`;
  const cur = (d.budgets || []).find((b) => b.id === owner) || { total: 0, categories: {} };
  const plan = planFor(owner);
  const cats = [...new Set([...d.settings.expenseCategories, ...Object.keys(cur.categories || {})])];
  return `<a class="back" href="#/budgets?owner=${owner}">${icon('back', 18)} Monthly budget</a>
  <h1>${owner === 'together' ? 'Joint budget' : 'Your budget'}</h1>
  <form class="card form" data-form="budget" data-owner="${owner}">
    <label class="field"><span>Money for the month (₹)</span><input name="total" inputmode="decimal" value="${h(amountToInput(cur.total) || '')}" placeholder="e.g. 85000"></label>
    <div class="alloc-left" data-alloc-left><span>Not split yet</span><span></span></div>
    ${owner === 'together' ? `<p class="hint" style="margin:0 0 12px">For each category, choose who looks after it in ${h(periodLabel(periodOf(today(), 'month'), 'month'))}. For example, ${h(n.brijesh)} handles Food and ${h(n.me)} handles Travel. It carries on to next month until you change it.</p>` : ''}
    <div class="alloc-grid">${cats.map((c, i) => `<div class="alloc"><i style="background:${catColor(i)}"></i><b>${h(c)}</b><small>Spent ${h(R(plan.spentBy.get(c) || 0))} this month</small><input name="cat" data-cat="${h(c)}" inputmode="decimal" placeholder="0" aria-label="${h(c)} amount" value="${h(amountToInput(cur.categories?.[c]) || '')}">
      ${owner === 'together' ? `<select name="who" data-cat="${h(c)}" aria-label="Who looks after ${h(c)}">${[['both', 'Both of us'], ['me', n.me], ['brijesh', n.brijesh]].map(([k, l]) => `<option value="${k}" ${(assignFor(d, periodOf(today(), 'month')).map[c] || 'both') === k ? 'selected' : ''}>${k === 'both' ? h(l) : 'Looked after by ' + h(l)}</option>`).join('')}</select>` : ''}</div>`).join('')}</div>
    <p class="hint">Leave a category empty to skip it. Money that is not split counts as savings.</p>
    <div class="actions"><button class="btn primary" type="submit">Save budget</button><a class="btn" href="#/budgets?owner=${owner}">Cancel</a></div>
  </form>`;
};

function updateAlloc(form) {
  const total = parseAmount(form.total.value) || 0;
  let split = 0;
  for (const i of form.querySelectorAll('input[name="cat"]')) split += parseAmount(i.value) || 0;
  const box = form.querySelector('[data-alloc-left]');
  const left = total - split;
  box.classList.toggle('over', total > 0 && left < 0);
  box.children[0].textContent = !total ? 'Split so far' : left >= 0 ? 'Not split yet' : 'Split is more than the month';
  box.children[1].textContent = !total ? formatINR(split) : left >= 0 ? `${formatINR(left)} → savings` : `${formatINR(-left)} over`;
}

// ---------------- gifts ----------------
function giftLink(url) {
  if (!url) return '';
  let shown = url;
  try { const u = new URL(url); shown = (u.hostname.replace(/^www\./, '') + u.pathname + u.search).slice(0, 70); } catch { /* keep as is */ }
  return `<a class="wish-link" href="${h(url)}" target="_blank" rel="noopener noreferrer">${icon('link', 15)} ${h(shown)}</a>`;
}
const GIFT_LABEL = { asked: 'Asked', planned: 'Planned', bought: 'Bought', given: 'Given', declined: 'Not now' };
function wishRow(g, viewer, actions) {
  const st = giftStatusFor(g, viewer);
  return `<div class="wish"><span class="wish-ic">${icon('gift', 24)}</span><div>
    <div class="wish-top"><b>${h(g.name)}</b>${g.price ? `<span class="amt">${h(R(g.price))}</span>` : ''}</div>
    <p><span class="chip st-${st}">${GIFT_LABEL[st]}</span> · ${h(formatDate(g.createdAt.slice(0, 10)))}${g.note ? ' · ' + h(g.note) : ''}</p>
    ${giftLink(g.link)}
    ${actions ? `<div class="actions">${actions}</div>` : ''}</div></div>`;
}

VIEWS.gifts = (r) => {
  const d = data();
  const n = names();
  const me = state.profile;
  if (!me) return `<section class="card">Choose who you are first. <a href="#/whoami">Choose</a></section>`;
  const partner = otherOf(me);
  const gifts = (d.gifts || []).filter((g) => !g.deleted).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const forPartner = gifts.filter((g) => g.to === me);
  const mine = gifts.filter((g) => g.from === me);
  const open = forPartner.filter((g) => ['asked', 'planned', 'bought'].includes(g.status));
  const done = forPartner.filter((g) => !['asked', 'planned', 'bought'].includes(g.status));
  const pot = (p) => { const row = planFor(p).rows.find((x) => x.category === 'Gifts'); return row || null; };
  const myPot = pot(me), theirPot = pot(partner);
  const waiting = mine.filter((g) => giftStatusFor(g, me) === 'asked').length;
  const act = (g) => {
    const id = h(g.id);
    if (g.status === 'asked') return `<button class="btn small" data-action="gift-status" data-id="${id}" data-status="planned">Plan it</button><a class="btn small primary" href="#/giftbuy/${encodeURIComponent(g.id)}">Bought it</a><button class="btn small" data-action="gift-status" data-id="${id}" data-status="declined">Not now</button>`;
    if (g.status === 'planned') return `<a class="btn small primary" href="#/giftbuy/${encodeURIComponent(g.id)}">Bought it</a><button class="btn small" data-action="gift-status" data-id="${id}" data-status="asked">Undo plan</button>`;
    if (g.status === 'bought') return `<button class="btn small primary" data-action="gift-status" data-id="${id}" data-status="given">Mark as given</button>${g.txId ? `<a class="btn small" href="#/tx/${encodeURIComponent(g.txId)}">See expense</a>` : ''}`;
    if (g.status === 'declined') return `<button class="btn small" data-action="gift-status" data-id="${id}" data-status="asked">Reconsider</button>`;
    return '';
  };
  return `
  <div class="welcome"><div><h1>Gifts</h1><p>Set money aside for each other, and ask for what you would like.</p></div>
    <div class="actions"><a class="btn primary" href="#/gift/new">${icon('gift', 18)} Ask ${h(n[partner])} for a gift</a></div></div>
  <div class="gift-pots">
    <div class="gift-pot mine"><div class="gp-head">${mascot(me, 34)}<div>Your gift budget for ${h(n[partner])}<small>${h(periodLabel(periodOf(today(), 'month'), 'month'))} · the Gifts line of your monthly budget</small></div><a class="btn small" style="margin-left:auto" href="#/budget/${me}">${myPot ? 'Change' : 'Set'}</a></div>
      ${myPot ? `<span class="gp-amt">${h(R(myPot.limit))}</span><div class="bud-bar"><i class="${levelOf(myPot.spent / myPot.limit)}" style="width:${Math.min(100, (myPot.spent / myPot.limit) * 100)}%"></i></div><div class="gp-foot"><span>${h(R(myPot.spent))} spent</span><span>${h(R(Math.max(0, myPot.limit - myPot.spent)))} left</span></div>`
        : `<p class="hint">No gift budget yet. Add an amount for Gifts in your monthly budget.</p>`}</div>
    <div class="gift-pot theirs"><div class="gp-head">${mascot(partner, 34)}<div>${h(n[partner])}'s gift budget for you<small>${h(n[partner])} decides how to use it</small></div></div>
      ${theirPot ? `<span class="gp-amt">${h(R(theirPot.limit))}</span>` : `<p class="hint">${h(n[partner])} has not set one yet.</p>`}
      <div class="gp-foot"><span>${waiting} of your ${waiting === 1 ? 'request is' : 'requests are'} waiting</span></div></div>
  </div>
  <div class="row-c">
    <section class="card"><div class="card-head"><h2>${mascot(partner, 24)} ${h(n[partner])} is asking for</h2>${open.length ? `<span class="chip st-asked">${open.length} open</span>` : ''}</div>
      ${open.length ? open.map((g) => wishRow(g, me, act(g))).join('') : `<p class="empty">${icon('gift', 22)} No open requests from ${h(n[partner])}.</p>`}
      ${done.length ? `<h3>Done</h3>${done.slice(0, 6).map((g) => wishRow(g, me, act(g))).join('')}` : ''}
      <p class="hint">"Bought it" records a Gifts expense for you without alerting ${h(n[partner])}. They see "Asked" until you mark it given, so it stays a surprise.</p></section>
    <section class="card"><div class="card-head"><h2>Your requests</h2></div>
      ${mine.length ? mine.map((g) => wishRow(g, me, g.status === 'asked' ? `<a class="btn small" href="#/gift/${encodeURIComponent(g.id)}">Edit</a><button class="btn small" data-action="gift-remove" data-id="${h(g.id)}">Remove</button>` : '')).join('')
        : `<p class="empty">${icon('gift', 22)} Nothing asked yet. Ask ${h(n[partner])} for something, with a link to the product.</p>`}</section>
  </div>`;
};

VIEWS.gift = (r) => {
  const d = data();
  const n = names();
  const me = state.profile;
  if (!me) return `<section class="card">Choose who you are first. <a href="#/whoami">Choose</a></section>`;
  const g = r.id === 'new' ? { id: '', name: '', link: '', price: null, note: '' } : (d.gifts || []).find((x) => x.id === r.id && x.from === me && !x.deleted);
  if (!g) return '<section class="card">That request was not found.</section>';
  return `<a class="back" href="#/gifts">${icon('back', 18)} Gifts</a><h1>${g.id ? 'Edit your request' : `Ask ${h(n[otherOf(me)])} for a gift`}</h1>
  <form class="card form narrow" data-form="gift" data-id="${h(g.id)}">
    <label class="field"><span>What would you like?</span><input name="name" maxlength="60" required value="${h(g.name)}" placeholder="e.g. Silver jhumka earrings"></label>
    <label class="field"><span>Product link (optional)</span><input name="link" type="url" inputmode="url" maxlength="500" value="${h(g.link)}" placeholder="https://www.amazon.in/s?k=silver+jhumka+earrings"></label>
    <div class="row2"><label class="field"><span>Approx price (₹, optional)</span><input name="price" inputmode="decimal" value="${h(amountToInput(g.price))}"></label>
    <label class="field"><span>Note (optional)</span><input name="note" maxlength="200" value="${h(g.note)}" placeholder="Size, colour, anything that helps"></label></div>
    <p class="form-error" role="alert"></p>
    <button class="btn primary" type="submit">${g.id ? 'Save changes' : `Send request to ${h(n[otherOf(me)])}`}</button>
    <p class="hint">${h(n[otherOf(me)])} gets a notification with the item. Paste a link from any shop.</p>
  </form>`;
};

VIEWS.giftbuy = (r) => {
  const d = data();
  const n = names();
  const me = state.profile;
  const g = (d.gifts || []).find((x) => x.id === r.id && !x.deleted && x.to === me);
  if (!g) return '<section class="card">That request was not found.</section>';
  const lastPay = localStorage.getItem(LAST_PAY);
  const accs = d.accounts.filter((a) => !a.archived && (a.owner === me || a.owner === 'together'));
  return `<a class="back" href="#/gifts">${icon('back', 18)} Gifts</a><h1>Bought: ${h(g.name)}</h1>
  <form class="card form narrow" data-form="giftbuy" data-id="${h(g.id)}">
    ${giftLink(g.link)}
    <label class="field amount-field"><span>What you paid (₹)</span><input name="amount" inputmode="decimal" required value="${h(amountToInput(g.price))}"></label>
    <div class="row2"><label class="field"><span>Paid from</span><select name="accountId">${accs.map((a) => `<option value="${h(a.id)}">${h(a.name)}</option>`).join('')}</select></label>
    <label class="field"><span>Payment method</span><select name="paymentMethod">${PAYMENT_METHODS.map((m) => `<option ${m === (lastPay || 'UPI') ? 'selected' : ''}>${h(m)}</option>`).join('')}</select></label></div>
    <label class="field"><span>Date</span><input type="date" name="date" value="${h(today())}" required></label>
    <p class="form-error" role="alert"></p>
    <button class="btn primary" type="submit">Record the gift expense</button>
    <p class="hint">Saved as a Gifts expense paid by ${h(n[me])}, with no alert to ${h(n[g.from])}. Mark it given when you hand it over.</p>
  </form>`;
};

// ---------------- recurring payments ----------------
const EVERY_LABEL = { week: 'Every week', month: 'Every month', year: 'Every year' };
VIEWS.recurring = () => {
  const d = data();
  const n = names();
  const t = today();
  const all = (d.recurring || []).filter((x) => !x.deleted).sort((a, b) => (a.nextDue < b.nextDue ? -1 : 1));
  const active = all.filter((x) => x.active);
  const due = dueRecurring(d, t, 7);
  const monthly = active.filter((x) => x.kind === 'expense').reduce((s, x) => s + (x.every === 'week' ? Math.round((x.amount * 52) / 12) : x.every === 'year' ? Math.round(x.amount / 12) : x.amount), 0);
  const row = (x) => `<div class="due"><span class="due-ic">${icon('repeat', 18)}</span><div><b>${h(x.name)}</b><small class="${x.active && x.nextDue < t ? 'late' : ''}">${h(EVERY_LABEL[x.every])} · ${x.active ? `next ${h(formatDate(x.nextDue))}` : 'paused'} · ${h(n[x.payer])}${x.paymentMethod ? ' · ' + h(x.paymentMethod) : ''} · ${h(x.category)}</small></div>
    <div class="due-r"><b class="${x.kind}">${x.kind === 'income' ? '+' : ''}${h(R(x.amount))}</b>${x.active ? `<button class="btn small" data-action="rec-record" data-id="${h(x.id)}">Record now</button>` : ''}<a class="btn small" href="#/rec/${encodeURIComponent(x.id)}" aria-label="Edit ${h(x.name)}">${icon('edit', 15)}</a></div></div>`;
  return `
  <div class="welcome"><div><h1>Repeat payments</h1><p>Rent, bills, subscriptions and salary, with the next due date.</p></div>
    <div class="actions"><a class="btn primary" href="#/rec/new">${icon('plus', 18)} Add repeat payment</a></div></div>
  <div class="stat-row">
    <div class="stat"><small>Active</small><b>${active.length}</b></div>
    <div class="stat"><small>Due in 7 days</small><b class="${due.length ? 'expense' : ''}">${due.length}</b></div>
    <div class="stat"><small>Spending a month</small><b>${h(R(monthly))}</b></div>
  </div>
  ${due.length ? `<section class="card"><div class="card-head"><h2>Due soon</h2></div><div class="due-list">${due.map(row).join('')}</div>
    <p class="hint">Record now adds it as a normal entry dated on its due date and moves the date forward.</p></section>` : ''}
  <section class="card"><div class="card-head"><h2>All repeat payments</h2></div>
    ${all.length ? `<div class="due-list">${all.map(row).join('')}</div>` : `<p class="empty">${icon('repeat', 22)} Nothing yet. Add rent, electricity, Netflix or your salary so you never miss one.</p>`}</section>`;
};

VIEWS.rec = (r) => {
  const d = data();
  const n = names();
  const me = state.profile || 'me';
  const x = r.id === 'new' ? { id: '', name: '', kind: 'expense', amount: null, payer: me, accountId: '', category: 'Bills & utilities', scope: 'Home', paymentMethod: localStorage.getItem(LAST_PAY) || 'UPI', every: 'month', nextDue: today(), active: true }
    : (d.recurring || []).find((y) => y.id === r.id && !y.deleted);
  if (!x) return '<section class="card">That recurring payment was not found.</section>';
  return `<a class="back" href="#/recurring">${icon('back', 18)} Recurring</a><h1>${x.id ? 'Edit repeat' : 'New repeat'}</h1>
  <form class="card form narrow" data-form="rec" data-id="${h(x.id)}" novalidate>
    <label class="field"><span>Name</span><input name="name" maxlength="40" required value="${h(x.name)}" placeholder="e.g. Rent, Netflix, Electricity"></label>
    <fieldset class="seg"><legend>Type</legend>${['expense', 'income'].map((k) => `<label class="${k}"><input type="radio" name="kind" value="${k}" ${x.kind === k ? 'checked' : ''}><span>${kindIcon(k)} ${k === 'expense' ? 'Payment' : 'Income'}</span></label>`).join('')}</fieldset>
    <div class="row2"><label class="field"><span>Amount (₹)</span><input name="amount" inputmode="decimal" required value="${h(amountToInput(x.amount))}"></label>
      <label class="field"><span>Repeats</span><select name="every">${REPEATS.map((k) => `<option value="${k}" ${x.every === k ? 'selected' : ''}>${EVERY_LABEL[k]}</option>`).join('')}</select></label></div>
    <div class="row2"><label class="field"><span>Next due date</span><input type="date" name="nextDue" required value="${h(x.nextDue)}"></label>
      <label class="field"><span>Payment method</span><select name="paymentMethod">${PAYMENT_METHODS.map((m) => `<option ${x.paymentMethod === m ? 'selected' : ''}>${h(m)}</option>`).join('')}</select></label></div>
    <fieldset class="seg"><legend data-payer-label>Paid by</legend>${['me', 'brijesh'].map((p) => `<label class="${p}"><input type="radio" name="payer" value="${p}" ${x.payer === p ? 'checked' : ''}><span>${mascot(p, 22)} ${h(n[p])}</span></label>`).join('')}</fieldset>
    <div class="row2"><label class="field"><span data-account-label>Account</span><select name="accountId" data-value="${h(x.accountId)}">${accountOptions(x)}</select></label>
      <div class="field"><span>Category</span><div class="combo"><input name="category" class="combo-in" data-value="${h(x.category)}" autocomplete="off" spellcheck="false" maxlength="40" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="Category" placeholder="Type or pick a category"><div class="combo-list" role="listbox" hidden></div></div></div></div>
    <fieldset class="seg"><legend>Marked as</legend>${SCOPES.map((s) => `<label class="scope-${s.toLowerCase()}"><input type="radio" name="scope" value="${s}" ${x.scope === s ? 'checked' : ''}><span>${s}</span></label>`).join('')}</fieldset>
    <label class="check"><input type="checkbox" name="active" ${x.active ? 'checked' : ''}> Active (show it as due)</label>
    <p class="form-error" role="alert"></p>
    <div class="actions"><button class="btn primary" type="submit">Save</button>${x.id ? '<button class="btn danger" type="button" data-action="rec-delete">Delete</button>' : ''}</div>
  </form>`;
};

// ---------------- end-of-day popup ----------------
function dayPopHtml(date) {
  const d = data();
  const n = names();
  const me = state.profile, other = otherOf(me);
  const res = dayResult(me, date);
  const month = date.slice(0, 7);
  const dayNum = Number(date.slice(8));
  const mine = activeTx(d).filter((t) => t.date === date && t.payer === me && !t.deleted);
  const spent = mine.filter((t) => t.kind === 'expense').reduce((s, t) => s + t.amount, 0);
  const earned = mine.filter((t) => t.kind === 'income').reduce((s, t) => s + t.amount, 0);
  const before = dayNum > 1 ? summarize(d, { view: me, from: `${month}-01`, to: addDays(date, -1) }).expense : 0;
  const avg = dayNum > 1 ? Math.round(before / (dayNum - 1)) : 0;
  const vsAvg = avg ? spent - avg : null;
  const cats = new Map();
  for (const t of mine) if (t.kind === 'expense') cats.set(t.category, (cats.get(t.category) || 0) + t.amount);
  const catRows = [...cats.entries()].sort((a, b) => b[1] - a[1]);
  const partner = activeTx(d).filter((t) => t.date === date && t.payer === other && t.kind === 'expense').reduce((s, t) => s + t.amount, 0);
  const week = [];
  const days = dailyTotals(d, { view: me, from: addDays(date, -6), to: date });
  for (let i = 6; i >= 0; i--) { const ds = addDays(date, -i); const dt = rangeDetail(me, ds, ds); week.push({ label: i ? new Date(ds + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }) : 'Today', amount: days.get(ds)?.expense || 0, income: dt.income, items: dt.items, more: dt.more }); }
  const long = new Date(date + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const mood = res.good ? (spent === 0 ? 'A no-spend day. Well done.' : 'Nicely done. Keep it going tomorrow.') : 'Tomorrow is a fresh start. A lighter day will balance it out.';
  return `<div class="dp-hero ${res.good ? 'good' : 'bad'}">
      <button type="button" class="icon-btn dp-x" data-action="close-pop" aria-label="Close">${icon('close', 18)}</button>
      <small>${h(long)}</small>
      <div class="dp-badge">${icon(res.good ? 'check' : 'out', 30)}</div>
      <h2>${h(res.title)}</h2>
      <p>${h(res.sub)}</p>
    </div>
    <div class="dp-body">
      <div class="dp-stats">
        <div><small>Spent today</small><b class="expense">${h(R(spent))}</b></div>
        <div><small>Earned today</small><b class="income">${h(R(earned))}</b></div>
        <div><small>Your daily average</small><b>${avg ? h(R(avg)) : '–'}</b>${vsAvg !== null ? `<em class="${vsAvg <= 0 ? 'up' : 'down'}">${vsAvg <= 0 ? h(R(-vsAvg)) + ' below' : h(R(vsAvg)) + ' above'}</em>` : ''}</div>
        <div><small>Entries</small><b>${mine.length}</b></div>
      </div>
      <div class="dp-grid">
        <section><h3>Where it went</h3>${catRows.length ? catRows.map(([c, a], i) => `<div class="cat-bar"><b>${h(c)}</b><span>${h(R(a))}</span><div class="bud-bar"><i style="width:${Math.max(4, Math.round((a / catRows[0][1]) * 100))}%;background:${catColor(i)}"></i></div></div>`).join('') : '<p class="hint">No spending today.</p>'}
          <h3>Both of you today</h3>
          <div class="dp-who"><span>${mascot(me, 26)} ${h(n[me])} <b>${h(R(spent))}</b></span><span>${mascot(other, 26)} ${h(n[other])} <b>${h(R(partner))}</b>${closureOf(other, date) ? ' <small class="ok-text">closed</small>' : ' <small class="muted">not closed</small>'}</span></div></section>
        <section><h3>Your last 7 days</h3>${simpleBars(week)}</section>
      </div>
      <p class="dp-mood">${h(mood)}</p>
      <div class="actions"><a class="btn" href="#/add?kind=expense" data-action="close-pop-go">Add something I missed</a><button class="btn primary" data-action="close-pop">${res.good ? 'Great, see you tomorrow' : 'Got it'}</button></div>
    </div>`;
}

function showDayPop(date) {
  if (!state.profile || !data()) return;
  $('#day-pop')?.remove();
  const dlg = document.createElement('dialog');
  dlg.id = 'day-pop';
  dlg.className = 'sheet day-pop';
  dlg.innerHTML = dayPopHtml(date);
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.showModal();
}

// Party popper: falling paper pieces. Skipped when the person prefers less motion.
function confetti(host) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  const colours = ['#6366F1', '#A855F7', '#10B981', '#F59E0B', '#F43F5E', '#06B6D4', '#EC4899'];
  let html = '';
  for (let i = 0; i < 110; i++) {
    const side = i % 2 ? 1 : -1;
    html += `<i style="--x:${(Math.random() * 100).toFixed(1)}%;--dx:${(side * (40 + Math.random() * 160)).toFixed(0)}px;--r:${(Math.random() * 720 - 360).toFixed(0)}deg;--d:${(1.6 + Math.random() * 1.6).toFixed(2)}s;--delay:${(Math.random() * .35).toFixed(2)}s;background:${colours[i % colours.length]};width:${6 + (i % 3) * 2}px;height:${10 + (i % 4) * 2}px;border-radius:${i % 5 === 0 ? '50%' : '2px'}"></i>`;
  }
  box.innerHTML = html;
  host.appendChild(box);
  setTimeout(() => box.remove(), 3800);
}

// ---------------- actions ----------------
async function markRead(ids) {
  const d = data();
  if (!d || !state.profile) return;
  const read = new Set(d.reads[state.profile]);
  const todo = ids.filter((id) => !read.has(id) && d.events.some((e) => e.id === id));
  if (!todo.length) return;
  todo.forEach((id) => state.alerted.add(id));
  try { await state.engine.commit(opMarkRead(state.profile, todo)); } catch { /* read state will retry next time */ }
  renderChrome();
}

function download(name, text, mime = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function restoreOp(imported) {
  const now = new Date().toISOString();
  return (dd) => {
    const copy = clone(imported);
    for (const k of Object.keys(dd)) delete dd[k];
    Object.assign(dd, copy, { epoch: { id: uid('ep'), at: now } });
    return {};
  };
}

async function renderBackups() {
  const box = $('#local-backups');
  if (!box) return;
  const list = (await cache.get('backups:' + state.cacheKey)) || [];
  box.innerHTML = list.length ? list.map((b, i) => `<div class="bal-row"><span>${h(formatDateTime(b.at, tz()))} · ${b.data.transactions.filter((t) => !t.deleted).length} entries</span><span><button class="btn small" data-action="backup-dl" data-i="${i}">Download</button> <button class="btn small" data-action="backup-restore" data-i="${i}">Restore</button></span></div>`).join('') : '<p class="muted">No backups yet. One is kept automatically after each sync (last 20).</p>';
}

const ACTIONS = {
  refresh: () => refresh(),
  'filter-close'(el) { el.closest('details')?.removeAttribute('open'); },
  drawer() { document.body.classList.add('drawer-open'); },
  'drawer-close'() { document.body.classList.remove('drawer-open'); },
  async signin() {
    if (prefs.mode === 'cloud') { go('#/setup'); return; }
    try { await auth.signIn(cfg); sessionStorage.removeItem('mb-email'); state.needsAuth = false; renderAll(); await refresh(); } catch (e) { toast(e.message, { kind: 'error' }); }
  },
  async 'signin-setup'() {
    try { await auth.signIn(cfg, { prompt: 'consent' }); sessionStorage.removeItem('mb-email'); renderPage(true); } catch (e) { toast(e.message, { kind: 'error' }); }
  },
  async 'start-demo'(el) {
    prefs.mode = 'demo'; prefs.profile = el.dataset.as; savePrefs();
    sessionStorage.setItem('mb-demo-as', el.dataset.as);
    await startEngine(); go('#/');
  },
  async 'demo-as'(el) {
    sessionStorage.setItem('mb-demo-as', el.dataset.as);
    history.replaceState(null, '', location.pathname + '#/');
    await startEngine(); go('#/');
  },
  async 'demo-offline'(el) { state.adapter.setOffline(el.checked); toast(el.checked ? 'Simulating no internet.' : 'Back online.'); if (!el.checked) refresh({ quiet: true }); },
  async 'demo-reset'() {
    if (!confirm('Delete all demo data in this browser?')) return;
    DemoAdapter.reset();
    for (const p of ['me', 'brijesh']) { await cache.del('data:demo:' + p); await cache.del('alerted:demo:' + p); await cache.del('backups:demo:' + p); }
    await startEngine(); go('#/');
  },
  async disconnect() {
    if (!confirm(`Disconnect this device? The shared data stays ${prefs.mode === 'cloud' ? 'on the server' : 'in Google Drive'}.`)) return;
    if (prefs.mode === 'drive') auth.signOut();
    if (prefs.mode === 'cloud') familyPass.clear();
    delete prefs.mode; delete prefs.fileId; delete prefs.folderId; delete prefs.profile; savePrefs();
    state.profile = null; state.needsAuth = false;
    state.engine = null; go('#/setup'); renderAll();
  },
  async 'pick-file'() {
    try {
      const id = await auth.pickSharedFile(cfg);
      if (!id) return;
      prefs.mode = 'drive'; prefs.fileId = id; delete prefs.profile; savePrefs();
      await startEngine(); go('#/');
    } catch (e) { toast(e.message, { kind: 'error' }); }
  },
  async claim(el) {
    if (prefs.mode === 'cloud') { go('#/setup'); return; }
    const p = el.dataset.as;
    const email = sessionStorage.getItem('mb-email') || '';
    state.profile = p; prefs.profile = p; savePrefs();
    if (state.engine) state.engine.actor = p;
    if (prefs.mode === 'drive' && email) {
      const r = await save(opUpdateProfile(p, { email }, ctx()), { ok: `You are ${names()[p]}.` });
      if (!r) return;
    }
    await handleAlerts();
    go('#/');
  },
  'toggle-delete'() { $('.delete-box')?.classList.toggle('hidden'); },
  async 'read-all'() { await markRead(unreadFor(data(), state.profile).map((e) => e.id)); renderPage(true); },
  async 'delete-goal'() {
    const form = $('form[data-form="goal"]');
    const g = data().goals.find((x) => x.id === form.dataset.id);
    if (!g || !confirm('Delete this goal? Transactions are not affected.')) return;
    await save(opUpsertGoal({ ...g, deleted: true }, ctx()), { ok: 'Goal deleted.', after: () => go('#/goals') });
  },
  async 'push-on'() {
    const token = prefs.mode === 'cloud' || (prefs.mode === 'drive' && auth.hasValidToken()) ? await pushToken() : null;
    try {
      const r = await push.enablePush(serverMode() ? cfg : { ...cfg, pushApiBase: '' }, token, pushFile());
      if (!r.ok) toast(r.reason === 'denied' ? 'Notifications are blocked. In-app alerts still work.' : r.reason === 'install-first' ? 'Add the app to your Home Screen first.' : 'Notifications were not turned on.', { kind: 'warn' });
      else toast(r.local ? 'Alerts on. You will be alerted while the app is open.' : 'Push alerts are on for this device.', { kind: 'ok' });
    } catch (e) { toast(`Could not turn on push: ${e.message}`, { kind: 'error' }); }
    renderPage(true);
  },
  async 'push-off'() {
    try { await push.disablePush(serverMode() ? cfg : { ...cfg, pushApiBase: '' }, prefs.mode === 'cloud' || auth.hasValidToken() ? await pushToken() : null, pushFile()); toast('Push turned off on this device.'); } catch (e) { toast(e.message, { kind: 'error' }); }
    renderPage(true);
  },
  async 'push-test'() {
    if (serverMode() && state.pushBackend && (prefs.mode === 'cloud' || auth.hasValidToken()) && (await push.isSubscribed())) {
      try { const r = await push.sendTestPush(cfg, await pushToken(), pushFile()); toast(`Test sent to ${r.sent} device(s).`, { kind: 'ok' }); return; } catch (e) { toast(`Push test failed: ${e.message}`, { kind: 'error' }); }
    }
    const shown = await push.showLocal('Money Buddies test', { body: 'Notifications work on this device.', tag: 'test' });
    toast(shown ? 'Test notification shown.' : 'In-app test: this is how an alert looks. Phone notifications are off or not supported.', { kind: 'note' });
  },
  export() { download(`money-buddies-${today()}.json`, JSON.stringify(data(), null, 2)); },
  async 'backup-dl'(el) { const list = (await cache.get('backups:' + state.cacheKey)) || []; const b = list[Number(el.dataset.i)]; if (b) download(`money-buddies-backup-${b.at.slice(0, 10)}.json`, JSON.stringify(b.data, null, 2)); },
  async 'backup-restore'(el) {
    const list = (await cache.get('backups:' + state.cacheKey)) || [];
    const b = list[Number(el.dataset.i)];
    if (!b || !confirm(`Restore the shared data to ${formatDateTime(b.at, tz())}? This replaces it for both people.`)) return;
    await save(restoreOp(b.data), { ok: 'Restored.' });
  },
  async 'drive-versions'() {
    const box = $('#drive-versions');
    box.innerHTML = '<p class="muted">Loading…</p>';
    try {
      const revs = await state.adapter.revisions();
      box.innerHTML = revs.slice(0, 30).map((r) => `<div class="bal-row"><span>${h(r.label || formatDateTime(r.modifiedTime, tz()))}${r.lastModifyingUser?.displayName ? ' · ' + h(r.lastModifyingUser.displayName) : ''}</span><button class="btn small" data-action="drive-restore" data-rev="${h(r.id)}">Restore</button></div>`).join('') || '<p class="muted">No versions found.</p>';
    } catch (e) { box.innerHTML = `<p class="warn-text">${h(e.message)}</p>`; }
  },
  async 'drive-restore'(el) {
    if (!confirm('Restore this copy? It replaces the shared data for both people.')) return;
    try { const d = validateData(await state.adapter.readRevision(el.dataset.rev)); await save(restoreOp(d), { ok: 'Restored.' }); } catch (e) { toast(e.message, { kind: 'error' }); }
  },
  'sb-toggle'() { prefs.sbMini = !prefs.sbMini; savePrefs(); applyLook(); renderChrome(); },
  'toggle-theme'() { prefs.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; savePrefs(); applyLook(); renderChrome(); renderPage(true); },
  'set-theme'(el) { prefs.theme = el.dataset.theme; savePrefs(); applyLook(); renderChrome(); renderPage(true); },
  'pick-shop'(el) {
    const form = el.closest('form');
    const m = MERCHANTS.find((x) => x.name === el.dataset.shop);
    if (!form || !m) return;
    const old = merchantOf(form.note.value);
    let rest = form.note.value.trim();
    if (old) { const at = rest.toLowerCase().indexOf(old.name.toLowerCase()); if (at >= 0) rest = (rest.slice(0, at) + rest.slice(at + old.name.length)).replace(/^[\s·,-]+|[\s·,-]+$/g, ''); }
    form.note.value = rest ? `${m.name} · ${rest}` : m.name;
    const cats = data().settings.expenseCategories;
    if (cats.includes(m.category)) { form.category.value = m.category; form.category.dataset.touched = '1'; form.category.dataset.value = m.category; }
    updateTxForm(form);
  },
  'pick-cat'(el) {
    const form = el.closest('form');
    if (!form?.category) return;
    form.category.value = el.dataset.cat;
    form.category.dataset.touched = '1';
    form.category.dataset.value = el.dataset.cat;
    updateTxForm(form);
  },
  'csv-export'() {
    const list = txQuery(new URLSearchParams('month=all')).list;
    download(`money-buddies-transactions-${today()}.csv`, csvOf(list), 'text/csv;charset=utf-8');
    toast(`Exported ${list.length} ${list.length === 1 ? 'entry' : 'entries'}.`, { kind: 'ok' });
  },
  'open-sheet'(el) { const dlg = document.getElementById(el.dataset.sheet); if (dlg && !dlg.open) dlg.showModal(); },
  'close-sheet'(el) { el.closest('dialog')?.close(); },
  async 'rec-record'(el) {
    const rec = (data().recurring || []).find((x) => x.id === el.dataset.id);
    if (!rec) return;
    await save(opRecordRecurring(rec.id, uid('tx'), ctx()), { ok: `${rec.name} recorded for ${formatDate(rec.nextDue)}.` });
  },
  async 'rec-delete'() {
    const form = $('form[data-form="rec"]');
    const rec = (data().recurring || []).find((x) => x.id === form?.dataset.id);
    if (!rec || !confirm(`Delete "${rec.name}"? Entries already recorded stay.`)) return;
    await save(opUpsertRecurring({ ...rec, deleted: true }, ctx()), { ok: 'Recurring payment deleted.', after: () => go('#/recurring') });
  },
  async 'gift-status'(el) {
    const label = { planned: 'Planned. It stays a surprise.', given: 'Marked as given.', declined: 'Marked as not now.', asked: 'Moved back to asked.' };
    await save(opSetGiftStatus(el.dataset.id, el.dataset.status, ctx()), { ok: label[el.dataset.status] || 'Saved.' });
  },
  async 'gift-remove'(el) {
    const g = (data().gifts || []).find((x) => x.id === el.dataset.id);
    if (!g || !confirm(`Remove your request for "${g.name}"?`)) return;
    await save(opAskGift({ ...g, deleted: true }, ctx()), { ok: 'Request removed.' });
  },
  async 'close-day'(el) {
    const date = el.dataset.date || today();
    const res = state.profile ? dayResult(state.profile, date) : null;
    const r = await save(opCloseDay(state.profile, date, ctx()));
    if (r) showDayPop(date);
    else if (res) toast(res.title, { kind: 'note' });
    if (!r || !serverMode() || !state.pushBackend) return;
    try { await push.closeDayRemote(cfg, await pushToken(), pushFile(), date); } catch (e) { console.warn('close-day sync failed', e.message); }
  },
  'close-pop-go'(el) { $('#day-pop')?.close(); go(el.getAttribute('href')); },
  'close-pop'() { const dlg = $('#day-pop'); if (dlg) { dlg.close(); dlg.remove(); } },
  'pdf-download'() {
    const month = $('#pdf-month')?.value || periodOf(today(), 'month');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([reportBytes(month)], { type: 'application/pdf' }));
    a.download = reportFileName(month);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  },
  async 'pdf-drive'(el) {
    const month = $('#pdf-month')?.value || periodOf(today(), 'month');
    if (state.needsAuth) { toast(signInLabel() + ' first.', { kind: 'warn' }); return; }
    el.disabled = true; el.textContent = 'Saving…';
    try {
      const file = await uploadReport(month);
      await save(opSaveReport(month, file.id, ctx()), { ok: `Saved "${reportFileName(month)}" to ${file.inSharedFolder ? 'the shared Drive folder' : 'your My Drive'}.` });
    } catch (e) { toast(`PDF not saved to Drive: ${e.message}`, { kind: 'error' }); }
    el.disabled = false; el.textContent = 'Save PDF to Drive';
  },
  async 'copy-upi'(el) {
    try { await navigator.clipboard.writeText(el.dataset.upi); toast('UPI ID copied.', { kind: 'ok' }); } catch { toast(el.dataset.upi); }
  },
  async 'settle-undo'(el) {
    const s = (data().settlements || []).find((x) => x.id === el.dataset.id);
    if (!s || !confirm(`Remove this payment record? ${s.accountId ? 'The amount owed and both account balances go' : 'The amount owed goes'} back to how it was before.`)) return;
    await save(opRecordSettlement({ id: s.id, deleted: true }, ctx()), { ok: 'Payment record removed.', after: () => renderPage(true) });
  },
  async install() { if (state.installPrompt) { state.installPrompt.prompt(); state.installPrompt = null; renderPage(true); } },
};

// ---------------- form handlers ----------------
const FORMS = {
  async cloud(form) {
    const err = form.querySelector('.form-error');
    const pass = form.pass.value.trim();
    const as = form.as ? form.as.value : familyPass.who() || prefs.profile;
    const pin = form.pin.value.trim();
    const email = form.email ? form.email.value.trim().toLowerCase() : '';
    const partner = form.partner ? form.partner.value.trim().toLowerCase() : '';
    err.textContent = '';
    if (!pass) { err.textContent = 'Enter the family passcode.'; form.pass.focus(); return; }
    if (as !== 'me' && as !== 'brijesh') { err.textContent = 'Choose who you are.'; return; }
    if (!/^\d{4,8}$/.test(pin)) { err.textContent = 'Your PIN is 4 to 8 digits.'; form.pin.focus(); return; }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Connecting…';
    try {
      const { version } = await CloudAdapter.check(API_BASE(), { pass, who: as, pin });
      familyPass.set({ pass, who: as, pin });
      if (!version) {
        const d = emptyData({ now: new Date().toISOString(), actor: as, epochId: uid('ep') });
        if (email) d.profiles[as].email = email;
        if (partner) d.profiles[otherOf(as)].email = partner;
        try { await new CloudAdapter({ base: API_BASE() }).create(d); } catch (e) { if (e.name !== 'VersionConflict') throw e; }
      }
      prefs.mode = 'cloud'; prefs.profile = as; delete prefs.fileId; delete prefs.folderId; savePrefs();
      await startEngine();
      if (version && data()) {
        if (email && data().profiles[as].email !== email) await save(opUpdateProfile(as, { email }, ctx()));
        if (partner && !data().profiles[otherOf(as)].email) await save(opUpdateProfile(otherOf(as), { email: partner }, ctx()));
      }
      toast(version ? 'Connected to your shared data.' : 'Shared data created. Give your partner the family passcode; they choose their own PIN.', { kind: 'ok', timeout: 6000 });
      go('#/');
    } catch (e) {
      err.textContent = e.name === 'NetworkError' ? 'Could not reach the server. Check the connection.' : e.message;
      btn.disabled = false; btn.textContent = prefs.mode === 'cloud' ? 'Unlock' : 'Connect';
    }
  },
  async tx(form) {
    const err = form.querySelector('.form-error');
    const amount = parseAmount(form.amount.value);
    if (!amount) { err.textContent = 'Enter an amount above zero, like 450 or 450.50.'; form.amount.focus(); return; }
    if (!(await resolveCategory(form))) return;
    const input = {
      kind: form.kind.value, amount, payer: form.payer.value, accountId: form.accountId.value,
      toAccountId: form.kind.value === 'transfer' ? form.toAccountId.value : null,
      category: form.category.value, scope: form.kind.value === 'transfer' ? 'Personal' : (form.scope.value || 'Personal'),
      date: form.date.value, note: form.note.value,
      paymentMethod: form.kind.value === 'transfer' ? null : (form.paymentMethod?.value || null),
    };
    err.textContent = '';
    if (input.paymentMethod) localStorage.setItem(LAST_PAY, input.paymentMethod);
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Saving…';
    let r;
    if (form.dataset.id) {
      r = await save(opUpdateTx(form.dataset.id, Number(form.dataset.version), input, ctx()), { ok: 'Changes saved.' });
    } else {
      r = await save(opCreateTx({ ...input, id: uid('tx') }, ctx()), { ok: 'Saved.' });
      if (r && input.kind === 'expense') budgetAlert(input);
    }
    if (r) go(`#/tx/${encodeURIComponent(r.txId)}`);
    else { btn.disabled = false; btn.textContent = form.dataset.id ? 'Save changes' : 'Save'; }
  },
  async fuel(form) {
    const err = form.querySelector('.form-error');
    const stop = (msg, el) => { err.textContent = msg; el.focus(); };
    const amount = parseAmount(form.amount.value), rate = parseAmount(form.rate.value);
    const odoText = form.odo.value.trim().replace(/,/g, '');
    if (!amount) return stop('Enter the fuel cost, like 500.', form.amount);
    if (!/^\d{1,7}(\.\d)?$/.test(odoText) || !Number(odoText)) return stop('Enter the meter reading from the dashboard, like 12450.', form.odo);
    if (!rate) return stop('Enter the price per litre, like 101.50.', form.rate);
    err.textContent = '';
    const input = { kind: 'expense', amount, payer: form.payer.value, accountId: form.accountId.value, toAccountId: null, category: 'Petrol', scope: form.scope.value || 'Personal',
      date: form.date.value, note: form.note.value, paymentMethod: form.paymentMethod.value, fuel: { vehicle: form.vehicle.value, odo: Number(odoText), rate, full: form.full.checked } };
    localStorage.setItem(LAST_PAY, input.paymentMethod);
    const btn = form.querySelector('button[type="submit"]'), label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Saving…';
    const res = form.dataset.id ? await save(opUpdateTx(form.dataset.id, Number(form.dataset.version), input, ctx()), { ok: 'Changes saved.' })
      : await save(opCreateTx({ ...input, id: uid('tx') }, ctx()), { ok: 'Fill saved.' });
    if (res && !form.dataset.id) budgetAlert(input);
    if (res) go(`#/tx/${encodeURIComponent(res.txId)}`);
    else { btn.disabled = false; btn.textContent = label; }
  },
  async vehicles(form) {
    const err = form.querySelector('.form-error');
    const wa = form.wa ? form.wa.value.trim() : prefs.wa || '';
    if (form.wa && wa && !phoneForWa(wa)) { err.textContent = 'Enter a 10-digit mobile number, or include the country code.'; form.wa.focus(); return; }
    const old = vehiclesOf(data());
    const cards = [...form.querySelectorAll('input[name="id"]')].map((x) => x.closest('.veh-card'));
    const seen = [];
    for (const [i, c] of cards.entries()) {
      const g = (k) => c.querySelector(`[name="${k}"]`).value.trim();
      const id = g('id');
      if (!id && !g('name')) continue;
      const km = g('serviceKm').replace(/,/g, '');
      if (km && !/^\d{1,7}$/.test(km)) { err.textContent = 'Enter the service reading in whole km.'; c.open = true; c.querySelector('[name="serviceKm"]').focus(); return; }
      seen.push({ id: id || uid('veh'), owner: state.profile || 'me', name: g('name'), type: g('type'), serviceKm: Number(km) || 0, insurance: g('insurance'), puc: g('puc'), hidden: !!form.elements[`remove-${i}`]?.checked });
    }
    if (!form.wa && !seen.length) { err.textContent = 'Enter a name for the vehicle.'; form.querySelector('[name="name"]').focus(); return; }
    err.textContent = '';
    prefs.wa = wa; savePrefs();
    // Vehicles not on this page: removed ones, and the other person's. They stay as they are.
    const hidden = old.filter((v) => !seen.some((x) => x.id === v.id));
    // A removed vehicle with no fills is dropped for good; one with fills is only hidden.
    const vehicles = [...seen, ...hidden].filter((v) => !v.hidden || fillsOf(data(), v.id).length);
    await save(opUpdateSettings({ vehicles }, ctx()), { ok: 'Vehicles saved.', after: () => go('#/fuel') });
  },
  async delete(form) {
    const r = await save(opDeleteTx(form.dataset.id, Number(form.dataset.version), form.reason.value, ctx()), { ok: 'Entry deleted. It stays in the history.' });
    if (r) renderPage(true);
  },
  async account(form) {
    const raw = form.openingBalance.value.trim();
    const neg = raw.startsWith('-');
    const pa = raw.replace(/^-/, '') === '0' || raw === '' ? 0 : parseAmount(raw.replace(/^-/, ''));
    if (pa === null) { toast('Enter a valid opening balance.', { kind: 'error' }); return; }
    const input = { id: form.dataset.id || uid('acc'), name: form.name.value, owner: form.owner.value, type: form.type.value, openingBalance: neg ? -pa : pa, archived: form.archived?.checked || false };
    await save(opUpsertAccount(input, ctx()), { ok: 'Account saved.', after: () => go('#/accounts') });
  },
  async goal(form) {
    const target = parseAmount(form.target.value);
    if (!target) { toast('Enter a target above zero.', { kind: 'error' }); return; }
    const accountIds = [...form.querySelectorAll('input[name="accountIds"]:checked')].map((i) => i.value);
    const existing = data().goals.find((g) => g.id === form.dataset.id);
    await save(opUpsertGoal({ ...(existing || {}), id: form.dataset.id || uid('goal'), name: form.name.value, owner: form.owner.value, target, accountIds, deleted: false, targetMonth: form.targetMonth.value || null }, ctx()), { ok: 'Goal saved.', after: (r) => go(`#/goal/${encodeURIComponent(r.id)}`) });
  },
  async names(form) {
    const d = data();
    if (form.me.value.trim() !== d.profiles.me.name) await save(opUpdateProfile('me', { name: form.me.value }, ctx()));
    if (form.brijesh.value.trim() !== d.profiles.brijesh.name) await save(opUpdateProfile('brijesh', { name: form.brijesh.value }, ctx()));
    for (const p of ['me', 'brijesh']) {
      const f = form[p + 'Email'];
      if (f && f.value.trim().toLowerCase() !== (data().profiles[p].email || '')) await save(opUpdateProfile(p, { email: f.value }, ctx()));
    }
    if (form.upi && state.profile) {
      const upi = form.upi.value.trim().toLowerCase();
      if (upi && !UPI_RE.test(upi)) { toast('Enter a UPI ID like name@okhdfcbank.', { kind: 'error' }); form.upi.focus(); return; }
      if (upi !== (data().profiles[state.profile].upi || '')) await save(opUpdateProfile(state.profile, { upi }, ctx()));
    }
    if (serverMode() && state.pushBackend) { try { await push.syncSettings(cfg, await pushToken(), pushFile()); } catch { /* next save retries */ } }
    toast('Saved.', { kind: 'ok' });
  },
  async rules(form) {
    const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
    await save(opUpdateSettings({
      notifyOnEdit: form.notifyOnEdit.checked, notifyOnDelete: form.notifyOnDelete.checked,
      suppressInternalTransfers: form.suppressInternalTransfers.checked, notifySelf: form.notifySelf.checked,
      expenseCategories: lines(form.expenseCategories.value), incomeCategories: lines(form.incomeCategories.value),
    }, ctx()), { ok: 'Rules saved.' });
  },
  async reminders(form) {
    const patch = {};
    for (const k of ['nightlyReminder', 'missedDayAlerts', 'emailAlerts', 'nightlyEmail', 'autoMonthlyPdf']) patch[k] = form[k].checked;
    const r = await save(opUpdateSettings(patch, ctx()), { ok: 'Reminders saved.' });
    if (r && serverMode() && state.pushBackend) {
      try { await push.syncSettings(cfg, await pushToken(), pushFile()); } catch (e) { toast(`Saved, but the server copy was not updated: ${e.message}`, { kind: 'warn' }); }
    }
  },
  async create(form) {
    const as = form.as.value;
    const partner = form.partner.value.trim().toLowerCase();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Creating…';
    try {
      const email = await auth.getEmail();
      sessionStorage.setItem('mb-email', email);
      const now = new Date().toISOString();
      const d = emptyData({ now, actor: as, epochId: uid('ep') });
      d.profiles[as].email = email;
      const { fileId, folderId } = await DriveAdapter.createShared(auth.getToken, d);
      prefs.mode = 'drive'; prefs.fileId = fileId; prefs.folderId = folderId; prefs.profile = as; savePrefs();
      if (partner) {
        try { await DriveAdapter.shareWith(auth.getToken, folderId, partner); toast(`Shared with ${partner}. They get an email from Google Drive.`, { kind: 'ok', timeout: 7000 }); }
        catch (e) { toast(`File created, but sharing failed: ${e.message}`, { kind: 'warn', timeout: 8000 }); }
      }
      await startEngine(); go('#/');
    } catch (e) {
      toast(e.message, { kind: 'error' });
      btn.disabled = false; btn.textContent = 'Create shared folder and file';
    }
  },
  async share(form) {
    try {
      let folderId = prefs.folderId;
      if (!folderId) folderId = (await state.adapter.parents())[0];
      if (!folderId) throw new Error('Could not find the shared folder.');
      await DriveAdapter.shareWith(auth.getToken, folderId, form.email.value.trim());
      toast('Shared. They get an email from Google Drive.', { kind: 'ok' });
    } catch (e) { toast(e.message, { kind: 'error' }); }
  },
  filters(form) {
    const p = new URLSearchParams();
    for (const k of ['view', 'kind', 'pay']) if (form[k] && form[k].value !== 'all') p.set(k, form[k].value);
    if (form.cat.value) p.set('cat', form.cat.value);
    const q = form.q.value.trim();
    if (q) p.set('q', q);
    const date = form.date.value;
    if (date === 'custom') {
      if (!form.from.value || !form.to.value || form.from.value > form.to.value) { toast('Choose a start date on or before the end date.', { kind: 'error' }); return; }
      p.set('from', form.from.value); p.set('to', form.to.value);
    } else p.set('month', date);
    if (form.deleted.checked) p.set('deleted', '1');
    history.replaceState(null, '', '#/transactions?' + p);
    renderPage(true);
  },

  search(form) {
    const q = form.q.value.trim();
    go('#/transactions?month=all' + (q ? '&q=' + encodeURIComponent(q) : ''));
  },
  calrange(form) {
    const err = form.querySelector('.form-error');
    const from = form.from.value, to = form.to.value;
    if (!from || !to || from > to) { if (err) err.textContent = 'Choose a start date on or before the end date.'; else toast('Choose a start date on or before the end date.', { kind: 'error' }); return; }
    const p = new URLSearchParams({ range: 'custom', from, to });
    if (form.view?.value) p.set('view', form.view.value);
    form.closest('details')?.removeAttribute('open');
    go('#/calendar?' + p);
  },
  analytics(form) {
    const p = new URLSearchParams();
    const val = (k) => form.elements[k]?.value;
    if (val('view')) p.set('view', val('view'));
    // Changing the dates in the panel means a custom range; otherwise keep the page's range.
    const datesChanged = val('from') && val('to') && (val('from') !== form.dataset.from || val('to') !== form.dataset.to);
    const range = datesChanged ? 'custom' : (val('range') || 'month');
    if (range !== 'month') p.set('range', range);
    if (range === 'custom') {
      if (!val('from') || !val('to') || val('from') > val('to')) { toast('Choose a start date on or before the end date.', { kind: 'error' }); return; }
      p.set('from', val('from')); p.set('to', val('to'));
    }
    const period = form.querySelector('input[name="period"]:checked')?.value || val('period');
    if (period && period !== 'month') p.set('period', period);
    const kind = form.querySelector('input[name="kind"]:checked')?.value || val('kind');
    if (kind && kind !== 'expense') p.set('kind', kind);
    if (form.compare && !form.compare.checked) p.set('compare', '0');
    const hidden = [...form.querySelectorAll('input[name="show"]')].filter((i) => !i.checked).map((i) => i.value);
    if (hidden.length) p.set('hide', hidden.join(','));
    form.closest('dialog')?.close();
    go('#/analytics' + (p.toString() ? '?' + p : ''));
  },
  async budget(form) {
    const owner = form.dataset.owner;
    const total = form.total.value.trim() ? parseAmount(form.total.value) : 0;
    if (total === null) { toast('Enter the money for the month as a number, like 85000.', { kind: 'error' }); form.total.focus(); return; }
    const categories = {};
    for (const i of form.querySelectorAll('input[name="cat"]')) {
      if (!i.value.trim()) continue;
      const v = parseAmount(i.value);
      if (v === null) { toast(`Check the amount for ${i.dataset.cat}.`, { kind: 'error' }); i.focus(); return; }
      if (v > 0) categories[i.dataset.cat] = v;
    }
    const split = Object.values(categories).reduce((s, v) => s + v, 0);
    if (total && split > total && !confirm(`The split (${formatINR(split)}) is more than the month (${formatINR(total)}). Save anyway?`)) return;
    const input = { total, categories };
    if (owner === 'together') {
      input.month = periodOf(today(), 'month');
      input.assign = {};
      for (const sel of form.querySelectorAll('select[name="who"]')) input.assign[sel.dataset.cat] = sel.value;
    }
    await save(opSetBudget(owner, input, ctx()), { ok: 'Monthly budget saved.', after: () => go(`#/budgets?owner=${owner}`) });
  },
  async gift(form) {
    const err = form.querySelector('.form-error');
    const name = form.name.value.trim();
    const link = form.link.value.trim();
    const price = form.price.value.trim() ? parseAmount(form.price.value) : null;
    if (!name) { err.textContent = 'Say what you would like.'; form.name.focus(); return; }
    if (form.price.value.trim() && price === null) { err.textContent = 'Enter the price as a number, like 2499.'; form.price.focus(); return; }
    if (link && !/^https?:\/\//i.test(link)) { err.textContent = 'The link should start with https://'; form.link.focus(); return; }
    err.textContent = '';
    const existing = (data().gifts || []).find((g) => g.id === form.dataset.id);
    await save(opAskGift({ ...(existing || {}), id: form.dataset.id || uid('gift'), name, link: link || null, price, note: form.note.value.trim() }, ctx()),
      { ok: existing ? 'Request updated.' : `Request sent to ${names()[otherOf(state.profile)]}.`, after: () => go('#/gifts') });
  },
  async opening(form) {
    const err = form.querySelector('.form-error'), v = {};
    for (const k of ['upi', 'cash']) {
      const raw = form[k].value.trim();
      v[k] = /^0*(\.0*)?$/.test(raw) ? 0 : parseAmount(raw);
      if (v[k] === null) { err.textContent = 'Enter an amount like 5000, or 0.'; form[k].focus(); return; }
    }
    err.textContent = '';
    await save(opSetOpening(state.profile, form.dataset.month, v, ctx()), { ok: 'Opening balance saved.', after: () => renderPage(true) });
  },
  async settle(form) {
    const err = form.querySelector('.form-error');
    const amount = parseAmount(form.amount.value);
    const from = form.from.value;
    if (!amount) { err.textContent = 'Enter the amount paid, above zero.'; form.amount.focus(); return; }
    if (!form.date.value) { err.textContent = 'Choose the date it was paid.'; return; }
    err.textContent = '';
    const n = names();
    await save(opRecordSettlement({ id: uid('stl'), from, to: otherOf(from), accountId: form.elements[`acc-${from}`]?.value || null, toAccountId: form.elements[`acc-${otherOf(from)}`]?.value || null, amount, date: form.date.value, method: form.method.value, ref: form.ref.value, note: form.note.value }, ctx()),
      { ok: `Recorded: ${n[from]} paid ${n[otherOf(from)]} ${formatINR(amount)}.`, after: () => go('#/settle') });
  },
  async giftbuy(form) {
    const err = form.querySelector('.form-error');
    const amount = parseAmount(form.amount.value);
    if (!amount) { err.textContent = 'Enter what you paid, above zero.'; form.amount.focus(); return; }
    err.textContent = '';
    localStorage.setItem(LAST_PAY, form.paymentMethod.value);
    await save(opBuyGift(form.dataset.id, uid('tx'), { accountId: form.accountId.value, amount, date: form.date.value, paymentMethod: form.paymentMethod.value }, ctx()),
      { ok: 'Gift expense recorded quietly. Mark it given when you hand it over.', after: () => go('#/gifts') });
  },
  async rec(form) {
    const err = form.querySelector('.form-error');
    const amount = parseAmount(form.amount.value);
    if (!form.name.value.trim()) { err.textContent = 'Give it a name, like Rent or Netflix.'; form.name.focus(); return; }
    if (!amount) { err.textContent = 'Enter an amount above zero.'; form.amount.focus(); return; }
    err.textContent = '';
    if (!(await resolveCategory(form))) return;
    const existing = (data().recurring || []).find((x) => x.id === form.dataset.id);
    const input = { ...(existing || {}), id: form.dataset.id || uid('rec'), name: form.name.value, kind: form.kind.value, amount, payer: form.payer.value,
      accountId: form.accountId.value, category: form.category.value, scope: form.scope.value || 'Home', paymentMethod: form.paymentMethod.value,
      every: form.every.value, nextDue: form.nextDue.value, active: form.active.checked, deleted: false, note: existing?.note || '' };
    await save(opUpsertRecurring(input, ctx()), { ok: 'Recurring payment saved.', after: () => go('#/recurring') });
  },
};

// After a new expense: warn when a split category reaches 80% or goes over.
function budgetAlert(input) {
  const views = [input.payer];
  if (input.scope !== 'Personal') views.push('together');
  const msgs = [];
  for (const v of views) {
    const plan = planFor(v);
    const row = plan.rows.find((x) => x.category === input.category);
    const label = v === 'together' ? 'Together' : v === state.profile ? 'Your' : `${names()[v]}'s`;
    if (row && row.limit) {
      const pct = row.spent / row.limit;
      if (pct >= 1) msgs.push(`${label} ${row.category} split is over by ${formatINR(row.spent - row.limit)}.`);
      else if (pct >= 0.8) msgs.push(`${label} ${row.category} split is at ${Math.round(pct * 100)}%: ${formatINR(row.limit - row.spent)} left.`);
    } else if (plan.planned && plan.spent > plan.planned) msgs.push(`${label} month is over the plan by ${formatINR(plan.spent - plan.planned)}.`);
  }
  if (msgs.length) setTimeout(() => toast(msgs.join(' '), { kind: 'warn', timeout: 7000 }), 400);
}

// ---------------- events ----------------
// Table rows that open a transaction (Home's recent table).
document.addEventListener('click', (e) => { const row = e.target.closest?.('tr[data-href]'); if (row && !e.target.closest('a,button')) go(row.dataset.href); });
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'INPUT') return;
  const fn = ACTIONS[el.dataset.action];
  if (fn) { e.preventDefault(); fn(el); }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset?.action === 'demo-offline') return ACTIONS['demo-offline'](el);
  if (el.dataset?.action === 'import') return importFile(el);
  const form = el.closest('form');
  if (!form) return;
  if (['tx', 'rec', 'fuel'].includes(form.dataset.form)) {
    if (el.tagName === 'SELECT') el.dataset.touched = '1';
    // Choosing a cash account means paying in cash, and the other way round.
    if (el.name === 'accountId' && form.paymentMethod) {
      const cash = data().accounts.find((a) => a.id === el.value)?.type === 'cash' && el.selectedOptions[0].dataset.owner !== 'together';
      if (cash) form.paymentMethod.value = 'Cash'; else if (form.paymentMethod.value === 'Cash') form.paymentMethod.value = el.selectedOptions[0].dataset.owner === 'together' ? 'Cash' : 'UPI';
    }
    if (el.name === 'kind' && form.dataset.form === 'tx') { form.category.dataset.touched = ''; form.category.dataset.value = ''; }
    if (el.name === 'vehicle') { prefs.vehicle = el.value; savePrefs(); updateFuel(form, true); }
    updateTxForm(form);
  }
  if (form.dataset.form === 'settle' && el.name === 'method') for (const p of ['me', 'brijesh']) { const s = form.elements[`acc-${p}`]; if (s) s.value = payAccount(data(), p, el.value, s.value); }
  if (form.dataset.form === 'filters' && (el.name === 'from' || el.name === 'to')) form.date.value = 'custom';
});
document.addEventListener('input', (e) => {
  const form = e.target.closest?.('form[data-form="budget"]');
  if (form) updateAlloc(form);
});
document.addEventListener('submit', (e) => {
  const form = e.target;
  const fn = FORMS[form.dataset.form];
  if (fn) { e.preventDefault(); fn(form); }
});

async function importFile(input) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const d = validateData(JSON.parse(await file.text()));
    if (!confirm(`Restore ${d.transactions.filter((t) => !t.deleted).length} entries from this file? It replaces the shared data for both people.`)) return;
    await save(restoreOp(d), { ok: 'Imported and restored.' });
  } catch (e) {
    toast(`Import failed: ${e instanceof ValidationError ? e.problems.join(' ') : e.message}`, { kind: 'error', timeout: 7000 });
  }
}

window.addEventListener('hashchange', () => {
  document.body.classList.remove('drawer-open');
  document.querySelectorAll('details[open].filter-wrap').forEach((x) => x.removeAttribute('open'));
  document.querySelectorAll('dialog#day-pop[open]').forEach((d) => { d.close(); d.remove(); });
  renderChrome(); renderPage(true);
});
// Close an open filter dropdown when clicking elsewhere.
document.addEventListener('click', (e) => {
  document.querySelectorAll('details[open].filter-wrap').forEach((x) => { if (!x.contains(e.target)) x.removeAttribute('open'); });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.body.classList.remove('drawer-open'); });
window.addEventListener('online', () => refresh({ quiet: true }));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); });
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installPrompt = e; });

function afterPage() {
  const r = parseRoute();
  if (r.name === 'data') renderBackups();
  if (r.name === 'budget') { const bf = $('form[data-form="budget"]'); if (bf) updateAlloc(bf); }
  if (r.name === 'transactions') {
    const f = $('form[data-form="filters"]');
    const q = f?.q;
    if (q) q.addEventListener('input', debounce(() => FORMS.filters(f), 350));
  }
}

function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms); }; }

async function poll() {
  if (!state.engine || state.needsAuth || document.visibilityState !== 'visible') return;
  const changed = await state.engine.checkForChanges();
  if (changed) { await resolveProfile(); await handleAlerts(); await snapshotBackup(); }
}

// Messages from the service worker (push received / notification tapped)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'push') refresh({ quiet: true });
    if (e.data?.type === 'open' && e.data.url) location.hash = e.data.url.replace(/^\/?#/, '');
  });
}

// ---------------- boot ----------------
async function boot() {
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      reg.update().catch(() => {});
      // Reload once when a newer version replaces an older one (not on the first install).
      const hadOld = !!navigator.serviceWorker.controller;
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadOld && !reloaded) { reloaded = true; location.reload(); } });
    } catch { /* app still works without it */ }
  }
  renderChrome();
  if (!prefs.mode) { if (parseRoute().name !== 'help') history.replaceState(null, '', '#/setup'); }
  await startEngine();
  renderAll();
  push.backendInfo(cfg).then((i) => {
    state.pushBackend = serverMode() ? i.enabled : false; state.pushEmail = i.email; state.cloudAvailable = i.cloud;
    if (['settings', 'setup'].includes(parseRoute().name)) renderPage(true);
  });
  setInterval(poll, Math.max(10, cfg.pollSeconds) * 1000);
  setInterval(renderChrome, 5 * 60 * 1000);
  $('#splash')?.remove();
}

// Re-run per-page hooks after renderPage from other paths
const _renderPage = renderPage;
renderPage = function (force) { _renderPage(force); afterPage(); }; // eslint-disable-line no-func-assign

boot();
