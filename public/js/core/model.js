// Shared data model, validation and the operations that change it.
// Every operation is idempotent: applying it twice gives the same result.
// That lets the sync engine safely re-apply an operation after a write race.

import { clone, isISODate, ValidationError, ConflictError, NotFoundError } from './util.js';
import { openingBalances, moneyKind } from './money.js';
import { DEFAULT_VEHICLES, cleanFuel, cleanVehicles } from './fuel.js';

export const PROFILES = ['me', 'brijesh'];
export const OWNERS = ['me', 'brijesh', 'together'];
export const SCOPES = ['Personal', 'Shared', 'Home'];
export const KINDS = ['expense', 'income', 'transfer'];
export const ACCOUNT_TYPES = ['bank', 'savings', 'cash', 'card', 'wallet'];
export const MAX_AMOUNT = 100_000_000_00; // 10 crore rupees, in paise

export const otherOf = (p) => (p === 'me' ? 'brijesh' : 'me');

export const PAYMENT_METHODS = ['UPI', 'Cash', 'Card', 'Net banking', 'Wallet', 'Other'];
export const REPEATS = ['week', 'month', 'year'];
export const DEFAULT_EXPENSE_CATEGORIES = ['Groceries', 'Home supplies', 'Rent', 'Bills & utilities', 'Food & dining', 'Transport', 'Petrol', 'Shopping', 'Health', 'Entertainment', 'Travel', 'Education', 'Gifts', 'Other'];
export const DEFAULT_INCOME_CATEGORIES = ['Salary', 'Business', 'Interest', 'Refund', 'Gift', 'Other'];

export function emptyData({ now, actor, epochId }) {
  const acc = (id, name, owner, type) => ({ id, name, owner, type, openingBalance: 0, archived: false, version: 1, createdAt: now, updatedAt: now, updatedBy: actor });
  return {
    schema: 1,
    app: 'money-buddies',
    rev: 1,
    updatedAt: now,
    updatedBy: actor,
    epoch: { id: epochId, at: now },
    profiles: {
      me: { id: 'me', name: 'Koshika', email: '', version: 1, updatedAt: now },
      brijesh: { id: 'brijesh', name: 'Brijesh', email: '', version: 1, updatedAt: now },
    },
    settings: {
      version: 1, updatedAt: now,
      notifyOnEdit: false,
      notifyOnDelete: true,
      suppressInternalTransfers: true,
      notifySelf: false,
      autoMonthlyPdf: true,
      emailAlerts: true,
      nightlyReminder: true,
      nightlyEmail: false,
      missedDayAlerts: true,
      timeZone: 'Asia/Kolkata',
      expenseCategories: [...DEFAULT_EXPENSE_CATEGORIES],
      incomeCategories: [...DEFAULT_INCOME_CATEGORIES],
      vehicles: clone(DEFAULT_VEHICLES),
    },
    accounts: [
      acc('acc_me_main', 'Koshika - Main account', 'me', 'bank'),
      acc('acc_me_savings', 'Koshika - Savings', 'me', 'savings'),
      acc('acc_br_1', 'Brijesh - Account 1', 'brijesh', 'bank'),
      acc('acc_br_2', 'Brijesh - Account 2', 'brijesh', 'bank'),
      acc('acc_home', 'Home fund', 'together', 'cash'),
    ],
    transactions: [],
    goals: [],
    events: [],
    reports: [],
    closures: [],
    budgets: [],
    recurring: [],
    gifts: [],
    settlements: [],
    reads: { me: [], brijesh: [] },
  };
}

// ---------- whole-file validation (used on every load and import) ----------

export function validateData(d) {
  const p = [];
  if (!d || typeof d !== 'object') throw new ValidationError(['The file is not a Money Buddies data file.']);
  if (d.app !== 'money-buddies') p.push('Missing app marker.');
  if (d.schema !== 1) p.push('Unknown schema version.');
  if (!d.epoch || typeof d.epoch.id !== 'string') p.push('Missing epoch.');
  if (!d.profiles || !d.profiles.me || !d.profiles.brijesh) p.push('Missing profiles.');
  if (!d.settings || typeof d.settings !== 'object') p.push('Missing settings.');
  for (const k of ['accounts', 'transactions', 'goals', 'events']) if (!Array.isArray(d[k])) p.push(`Missing ${k} list.`);
  if (!d.reads || !Array.isArray(d.reads.me) || !Array.isArray(d.reads.brijesh)) p.push('Missing read state.');
  if (!p.length) {
    for (const t of d.transactions) {
      if (!t || typeof t.id !== 'string' || !Number.isInteger(t.amount) || !KINDS.includes(t.kind) || !Number.isInteger(t.version)) { p.push('A transaction record is damaged.'); break; }
    }
    for (const a of d.accounts) {
      if (!a || typeof a.id !== 'string' || !OWNERS.includes(a.owner) || !Number.isInteger(a.version)) { p.push('An account record is damaged.'); break; }
    }
  }
  if (p.length) throw new ValidationError(p);
  if (!Array.isArray(d.reports)) d.reports = [];
  if (!Array.isArray(d.closures)) d.closures = [];
  if (!Array.isArray(d.budgets)) d.budgets = [];
  if (!Array.isArray(d.recurring)) d.recurring = [];
  if (!Array.isArray(d.gifts)) d.gifts = [];
  if (!Array.isArray(d.settlements)) d.settlements = [];
  for (const [k, v] of [['emailAlerts', true], ['nightlyReminder', true], ['nightlyEmail', false], ['missedDayAlerts', true]]) if (d.settings[k] === undefined) d.settings[k] = v;
  if (d.settings.autoMonthlyPdf === undefined) d.settings.autoMonthlyPdf = true;
  if (!Array.isArray(d.settings.vehicles)) d.settings.vehicles = clone(DEFAULT_VEHICLES);
  return d;
}

// ---------- UPI and cash ----------
// Cash is paid from the person's cash account, UPI, card and net banking from a
// bank account. Joint accounts, and people without a cash account, stay as chosen.
export function payAccount(data, who, method, id) {
  const a = data.accounts.find((x) => x.id === id);
  if (!a || a.owner !== who) return id;
  const pick = (type) => data.accounts.find((x) => x.owner === who && x.type === type && !x.archived)?.id || id;
  if (method === 'Cash' && a.type !== 'cash') return pick('cash');
  if (['UPI', 'Card', 'Net banking'].includes(method) && a.type === 'cash') return pick('bank');
  return id;
}

// What a person had in UPI (bank) and cash when a month began. Kept on the
// accounts, so every balance in the app starts from the same numbers.
export function opSetOpening(who, month, { upi, cash }, ctx) {
  requireCtx(ctx);
  return (data) => {
    const p = [];
    if (!PROFILES.includes(who) || who !== ctx.actor) p.push('You can set only your own opening balance.');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month))) p.push('Choose the month.');
    for (const v of [upi, cash]) if (!Number.isInteger(v) || v < 0 || v > MAX_AMOUNT) { p.push('Enter UPI and cash as zero or more.'); break; }
    const own = data.accounts.filter((a) => a.owner === who && !a.archived);
    const bank = own.find((a) => a.type === 'bank');
    if (!bank) p.push('Add a bank account first, on the Accounts page.');
    if (p.length) throw new ValidationError(p);
    if (bank.lastOpId === ctx.opId) return { id: bank.id };
    let till = own.find((a) => a.type === 'cash');
    if (!till) {
      till = { id: `acc_${who}_cash`, name: `${data.profiles[who].name} - Cash`.slice(0, 40), owner: who, type: 'cash', openingBalance: 0, archived: false, version: 0, createdAt: ctx.now };
      const old = data.accounts.find((a) => a.id === till.id); // archived or changed to another type earlier
      if (old) till = { ...old, type: 'cash', archived: false }; else data.accounts.push(till);
    }
    const start = openingBalances(data, month);
    const rest = (kind, id) => data.accounts.filter((a) => a.owner === who && a.id !== id && moneyKind(a) === kind).reduce((s, a) => s + (start.get(a.id) || 0), 0);
    const put = (a, amount) => {
      const rec = { ...a, openings: { ...a.openings, [month]: amount }, version: a.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
      data.accounts[data.accounts.findIndex((x) => x.id === a.id)] = rec;
    };
    put(bank, upi - rest('upi', bank.id));
    put(till, cash - rest('cash', till.id));
    // Cash already entered from this month on must come out of cash, not UPI.
    data.transactions.forEach((t, i) => {
      if (t.deleted || t.date < `${month}-01` || t.kind === 'transfer' || t.payer !== who) return;
      const accountId = payAccount(data, who, t.paymentMethod, t.accountId);
      if (accountId !== t.accountId) data.transactions[i] = { ...t, accountId, version: t.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor };
    });
    return { id: bank.id };
  };
}

// ---------- transaction validation ----------

export function cleanTx(input, data) {
  const p = [];
  const kind = input.kind;
  if (!KINDS.includes(kind)) p.push('Choose expense, income or transfer.');
  const amount = input.amount;
  if (!Number.isInteger(amount) || amount <= 0) p.push('Enter an amount above zero.');
  else if (amount > MAX_AMOUNT) p.push('Amount is too large.');
  if (!isISODate(input.date)) p.push('Enter a valid date.');
  if (!PROFILES.includes(input.payer)) p.push('Choose who paid.');
  const acc = data.accounts.find((a) => a.id === input.accountId);
  if (!acc) p.push('Choose an account.');
  else if (acc.archived) p.push('That account is archived.');
  else if (acc.owner !== 'together' && acc.owner !== input.payer) p.push('That account belongs to the other person.');
  let toAccountId = null;
  if (kind === 'transfer') {
    const to = data.accounts.find((a) => a.id === input.toAccountId);
    if (!to) p.push('Choose the account the money goes to.');
    else if (to.archived) p.push('The destination account is archived.');
    else if (to.id === input.accountId) p.push('Choose two different accounts.');
    toAccountId = input.toAccountId;
  }
  const scope = kind === 'transfer' ? 'Personal' : input.scope;
  if (!SCOPES.includes(scope)) p.push('Mark it Personal, Shared or Home.');
  const category = kind === 'transfer' ? 'Transfer' : String(input.category ?? '').trim();
  if (kind !== 'transfer' && (!category || category.length > 40)) p.push('Choose a category.');
  const note = String(input.note ?? '').trim();
  if (note.length > 200) p.push('Keep the note under 200 characters.');
  const paymentMethod = kind !== 'transfer' && PAYMENT_METHODS.includes(input.paymentMethod) ? input.paymentMethod : null;
  const fuel = kind === 'expense' && input.fuel ? cleanFuel(input, data, p) : null;
  if (p.length) throw new ValidationError(p);
  return { kind, amount, date: input.date, payer: input.payer, accountId: payAccount(data, input.payer, paymentMethod, input.accountId), toAccountId, scope, category, note, paymentMethod, ...(fuel ? { fuel } : {}) };
}

export function isInternalTransfer(tx, data) {
  if (tx.kind !== 'transfer') return false;
  const a = data.accounts.find((x) => x.id === tx.accountId);
  const b = data.accounts.find((x) => x.id === tx.toAccountId);
  return !!a && !!b && a.owner === b.owner;
}

export function snapshotOf(tx) {
  return { kind: tx.kind, amount: tx.amount, category: tx.category, note: tx.note, scope: tx.scope, date: tx.date, payer: tx.payer };
}

export function shouldNotify(data, type, tx) {
  const s = data.settings;
  if (type === 'tx.updated' && !s.notifyOnEdit) return false;
  if (type === 'tx.deleted' && !s.notifyOnDelete) return false;
  if (tx.kind === 'transfer' && s.suppressInternalTransfers && isInternalTransfer(tx, data)) return false;
  return true;
}

function makeEvent(data, type, tx, ctx, prev) {
  const notify = shouldNotify(data, type, tx);
  const recipients = data.settings.notifySelf ? [ctx.actor, otherOf(ctx.actor)] : [otherOf(ctx.actor)];
  const ev = {
    id: `evt_${ctx.opId}`,
    type,
    txId: tx.id,
    actor: ctx.actor,
    at: ctx.now,
    version: 1,
    updatedAt: ctx.now,
    notify,
    recipients,
    snapshot: snapshotOf(tx),
  };
  if (prev) ev.prev = prev;
  return ev;
}

function existingResult(data, txId, opId) {
  const evId = `evt_${opId}`;
  const ev = data.events.find((e) => e.id === evId);
  return { txId, eventIds: ev ? [ev.id] : [], already: true };
}

function requireCtx(ctx) {
  if (!ctx || !PROFILES.includes(ctx.actor) || !ctx.now || !ctx.opId) throw new Error('Operation context is incomplete.');
}

// ---------- operations: each returns (data) => result and mutates data ----------

export function opCreateTx(input, ctx) {
  requireCtx(ctx);
  const id = input.id;
  if (!id) throw new Error('Transaction id is required.');
  return (data) => {
    if (data.transactions.some((t) => t.id === id)) return existingResult(data, id, ctx.opId);
    const clean = cleanTx(input, data);
    const tx = { id, ...clean, version: 1, createdBy: ctx.actor, createdAt: ctx.now, updatedBy: ctx.actor, updatedAt: ctx.now, lastOpId: ctx.opId, deleted: false };
    data.transactions.push(tx);
    const ev = makeEvent(data, 'tx.created', tx, ctx);
    data.events.push(ev);
    return { txId: id, eventIds: [ev.id], already: false };
  };
}

export function opUpdateTx(txId, baseVersion, patch, ctx) {
  requireCtx(ctx);
  return (data) => {
    const i = data.transactions.findIndex((t) => t.id === txId);
    if (i < 0) throw new NotFoundError('This transaction no longer exists.');
    const cur = data.transactions[i];
    if (cur.lastOpId === ctx.opId) return existingResult(data, txId, ctx.opId);
    if (cur.deleted) throw new ConflictError('This transaction was deleted by someone else.');
    if (cur.version !== baseVersion) throw new ConflictError(`${data.profiles[cur.updatedBy]?.name || 'Someone'} changed this transaction while you were editing. Open it again and redo your change.`);
    const merged = { ...cur, ...patch };
    const clean = cleanTx(merged, data);
    const changed = Object.keys(clean).some((k) => JSON.stringify(clean[k] ?? null) !== JSON.stringify(cur[k] ?? null));
    if (!changed) return { txId, eventIds: [], already: false, unchanged: true };
    const next = { ...cur, ...clean, version: cur.version + 1, updatedBy: ctx.actor, updatedAt: ctx.now, lastOpId: ctx.opId };
    data.transactions[i] = next;
    const ev = makeEvent(data, 'tx.updated', next, ctx, snapshotOf(cur));
    data.events.push(ev);
    return { txId, eventIds: [ev.id], already: false };
  };
}

export function opDeleteTx(txId, baseVersion, reason, ctx) {
  requireCtx(ctx);
  return (data) => {
    const i = data.transactions.findIndex((t) => t.id === txId);
    if (i < 0) throw new NotFoundError('This transaction no longer exists.');
    const cur = data.transactions[i];
    if (cur.lastOpId === ctx.opId) return existingResult(data, txId, ctx.opId);
    if (cur.deleted) throw new ConflictError('This transaction is already deleted.');
    if (cur.version !== baseVersion) throw new ConflictError('This transaction changed since you opened it. Open it again first.');
    const next = { ...cur, deleted: true, deletedAt: ctx.now, deletedBy: ctx.actor, deleteReason: String(reason || '').slice(0, 200), version: cur.version + 1, updatedBy: ctx.actor, updatedAt: ctx.now, lastOpId: ctx.opId };
    data.transactions[i] = next;
    const ev = makeEvent(data, 'tx.deleted', next, ctx);
    data.events.push(ev);
    return { txId, eventIds: [ev.id], already: false };
  };
}

export function opMarkRead(profile, eventIds) {
  return (data) => {
    const set = new Set(data.reads[profile] || []);
    for (const id of eventIds) set.add(id);
    data.reads[profile] = [...set].sort();
    return { count: eventIds.length };
  };
}

export function opUpsertAccount(input, ctx) {
  requireCtx(ctx);
  return (data) => {
    const p = [];
    const name = String(input.name || '').trim();
    if (!name || name.length > 40) p.push('Give the account a name (up to 40 characters).');
    if (!OWNERS.includes(input.owner)) p.push('Choose who owns the account.');
    if (!ACCOUNT_TYPES.includes(input.type)) p.push('Choose an account type.');
    if (!Number.isInteger(input.openingBalance) || Math.abs(input.openingBalance) > MAX_AMOUNT) p.push('Enter a valid opening balance.');
    if (p.length) throw new ValidationError(p);
    const i = data.accounts.findIndex((a) => a.id === input.id);
    if (i >= 0) {
      const cur = data.accounts[i];
      if (cur.lastOpId === ctx.opId) return { id: cur.id };
      if (cur.owner !== input.owner && data.transactions.some((t) => !t.deleted && (t.accountId === cur.id || t.toAccountId === cur.id))) {
        throw new ValidationError(['This account already has transactions, so its owner cannot change.']);
      }
      data.accounts[i] = { ...cur, name, owner: input.owner, type: input.type, openingBalance: input.openingBalance, archived: !!input.archived, version: cur.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    } else {
      data.accounts.push({ id: input.id, name, owner: input.owner, type: input.type, openingBalance: input.openingBalance, archived: false, version: 1, createdAt: ctx.now, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId });
    }
    return { id: input.id };
  };
}

export function opUpsertGoal(input, ctx) {
  requireCtx(ctx);
  return (data) => {
    const p = [];
    const name = String(input.name || '').trim();
    if (!name || name.length > 40) p.push('Give the goal a name (up to 40 characters).');
    if (!OWNERS.includes(input.owner)) p.push('Choose whose goal it is.');
    if (!Number.isInteger(input.target) || input.target <= 0 || input.target > MAX_AMOUNT) p.push('Enter a target above zero.');
    const ids = Array.isArray(input.accountIds) ? input.accountIds.filter((id) => data.accounts.some((a) => a.id === id)) : [];
    if (!ids.length) p.push('Link at least one account that holds this saving.');
    const targetMonth = input.targetMonth ? String(input.targetMonth) : null;
    if (targetMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonth)) p.push('Choose a valid target month.');
    if (p.length) throw new ValidationError(p);
    const i = data.goals.findIndex((g) => g.id === input.id);
    if (i >= 0) {
      const cur = data.goals[i];
      if (cur.lastOpId === ctx.opId) return { id: cur.id };
      data.goals[i] = { ...cur, name, owner: input.owner, target: input.target, targetMonth, accountIds: ids, deleted: !!input.deleted, version: cur.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    } else {
      data.goals.push({ id: input.id, name, owner: input.owner, target: input.target, targetMonth, accountIds: ids, deleted: false, version: 1, createdAt: ctx.now, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId });
    }
    return { id: input.id };
  };
}

export function opUpdateSettings(patch, ctx) {
  requireCtx(ctx);
  return (data) => {
    const cur = data.settings;
    if (cur.lastOpId === ctx.opId) return {};
    const allowed = ['notifyOnEdit', 'notifyOnDelete', 'suppressInternalTransfers', 'notifySelf', 'autoMonthlyPdf', 'emailAlerts', 'nightlyReminder', 'nightlyEmail', 'missedDayAlerts', 'timeZone', 'expenseCategories', 'incomeCategories', 'vehicles'];
    const next = { ...cur };
    for (const k of allowed) if (k in patch) next[k] = clone(patch[k]);
    for (const k of ['notifyOnEdit', 'notifyOnDelete', 'suppressInternalTransfers', 'notifySelf', 'autoMonthlyPdf', 'emailAlerts', 'nightlyReminder', 'nightlyEmail', 'missedDayAlerts']) next[k] = !!next[k];
    for (const k of ['expenseCategories', 'incomeCategories']) {
      next[k] = [...new Set((next[k] || []).map((c) => String(c).trim()).filter((c) => c && c.length <= 40))].slice(0, 60);
      if (!next[k].length) throw new ValidationError(['Keep at least one category.']);
    }
    if ('vehicles' in patch) { const p = []; next.vehicles = cleanVehicles(next.vehicles, p); if (p.length) throw new ValidationError(p); }
    data.settings = { ...next, version: cur.version + 1, updatedAt: ctx.now, lastOpId: ctx.opId };
    return {};
  };
}

export function opUpdateProfile(id, patch, ctx) {
  requireCtx(ctx);
  return (data) => {
    if (!PROFILES.includes(id)) throw new ValidationError(['Unknown profile.']);
    const cur = data.profiles[id];
    if (cur.lastOpId === ctx.opId) return {};
    const name = 'name' in patch ? String(patch.name || '').trim().slice(0, 30) : cur.name;
    const email = 'email' in patch ? String(patch.email || '').trim().toLowerCase().slice(0, 120) : cur.email;
    const upi = 'upi' in patch ? String(patch.upi || '').trim().toLowerCase() : (cur.upi || '');
    if (!name) throw new ValidationError(['Display name cannot be empty.']);
    if (upi && !UPI_RE.test(upi)) throw new ValidationError(['Enter a UPI ID like name@okhdfcbank.']);
    data.profiles[id] = { ...cur, name, email, upi, version: cur.version + 1, updatedAt: ctx.now, lastOpId: ctx.opId };
    return {};
  };
}

// Monthly PDF reports saved to Drive. One record per month, so only one
// device makes each report. A stale "pending" claim (over 1 hour) can be retaken.
export function opClaimReport(month, ctx) {
  requireCtx(ctx);
  return (data) => {
    data.reports ||= [];
    const cur = data.reports.find((r) => r.id === month);
    if (cur && cur.lastOpId === ctx.opId) return { claimed: true };
    if (cur && (cur.status === 'saved' || Date.parse(ctx.now) - Date.parse(cur.updatedAt) < 3600_000)) return { claimed: false };
    const rec = { id: month, month, status: 'pending', fileId: null, by: ctx.actor, version: (cur?.version || 0) + 1, updatedAt: ctx.now, lastOpId: ctx.opId };
    if (cur) data.reports[data.reports.indexOf(cur)] = rec; else data.reports.push(rec);
    return { claimed: true };
  };
}

export function opSaveReport(month, fileId, ctx) {
  requireCtx(ctx);
  return (data) => {
    data.reports ||= [];
    const cur = data.reports.find((r) => r.id === month);
    if (cur && cur.lastOpId === ctx.opId) return {};
    const rec = { id: month, month, status: 'saved', fileId, by: ctx.actor, version: (cur?.version || 0) + 1, updatedAt: ctx.now, lastOpId: ctx.opId };
    if (cur) data.reports[data.reports.indexOf(cur)] = rec; else data.reports.push(rec);
    return {};
  };
}

// "Done for today": a person confirms they have added the day's expenses.
export function closureId(profile, date) { return `${profile}:${date}`; }

export function opCloseDay(profile, date, ctx) {
  requireCtx(ctx);
  return (data) => {
    if (!PROFILES.includes(profile)) throw new ValidationError(['Unknown profile.']);
    if (!isISODate(date)) throw new ValidationError(['Invalid date.']);
    data.closures ||= [];
    const id = closureId(profile, date);
    const cur = data.closures.find((c) => c.id === id);
    if (cur && cur.lastOpId === ctx.opId) return { id };
    const mine = data.transactions.filter((t) => !t.deleted && t.date === date && t.payer === profile && t.kind === 'expense');
    const rec = { id, profile, date, count: mine.length, total: mine.reduce((s, t) => s + t.amount, 0), closedAt: ctx.now, version: (cur?.version || 0) + 1, updatedAt: ctx.now, lastOpId: ctx.opId };
    if (cur) data.closures[data.closures.indexOf(cur)] = rec; else data.closures.push(rec);
    return { id };
  };
}

export function isClosed(data, profile, date) {
  return (data.closures || []).some((c) => c.id === closureId(profile, date));
}

// ---------- budgets: one record per owner (me, brijesh, together) ----------
export function opSetBudget(owner, input, ctx) {
  requireCtx(ctx);
  return (data) => {
    const p = [];
    if (!OWNERS.includes(owner)) p.push('Choose whose budget it is.');
    const total = input.total ?? 0;
    if (!Number.isInteger(total) || total < 0 || total > MAX_AMOUNT) p.push('Enter a monthly budget of zero or more.');
    const categories = {};
    for (const [k, v] of Object.entries(input.categories || {})) {
      const name = String(k).trim();
      if (!name || name.length > 40) continue;
      if (!Number.isInteger(v) || v < 0 || v > MAX_AMOUNT) { p.push(`Check the limit for ${name}.`); continue; }
      if (v > 0) categories[name] = v;
    }
    // Together only: who looks after each category, saved for a month and carried forward.
    let assignPatch = null;
    if (input.assign !== undefined) {
      if (owner !== 'together') p.push('Only the Together split has someone looking after each category.');
      else if (!/^\d{4}-\d{2}$/.test(String(input.month || ''))) p.push('Choose the month for who looks after what.');
      else {
        assignPatch = {};
        for (const [k, v] of Object.entries(input.assign || {})) {
          if (v === 'both' || v === '' || v == null) continue;
          if (v !== 'me' && v !== 'brijesh') { p.push(`Choose who looks after ${k}.`); continue; }
          if (categories[k]) assignPatch[k] = v;
        }
      }
    }
    if (p.length) throw new ValidationError(p);
    data.budgets ||= [];
    const cur = data.budgets.find((b) => b.id === owner);
    if (cur && cur.lastOpId === ctx.opId) return { id: owner };
    const assign = { ...(cur?.assign || {}) };
    if (assignPatch) assign[input.month] = assignPatch;
    const rec = { id: owner, owner, total, categories, version: (cur?.version || 0) + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    if (Object.keys(assign).length) rec.assign = assign;
    if (cur) data.budgets[data.budgets.indexOf(cur)] = rec; else data.budgets.push(rec);
    return { id: owner };
  };
}

// ---------- recurring payments (rent, subscriptions, salary) ----------
export function nextDate(iso, every) {
  const [y, m, d] = iso.split('-').map(Number);
  if (every === 'week') { const t = new Date(Date.UTC(y, m - 1, d + 7)); return t.toISOString().slice(0, 10); }
  const ny = every === 'year' ? y + 1 : y + (m === 12 ? 1 : 0);
  const nm = every === 'year' ? m : (m === 12 ? 1 : m + 1);
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function opUpsertRecurring(input, ctx) {
  requireCtx(ctx);
  return (data) => {
    data.recurring ||= [];
    const p = [];
    const name = String(input.name || '').trim();
    if (!name || name.length > 40) p.push('Give it a name, like Rent or Netflix.');
    if (!['expense', 'income'].includes(input.kind)) p.push('Choose expense or income.');
    if (!REPEATS.includes(input.every)) p.push('Choose how often it repeats.');
    if (p.length) throw new ValidationError(p);
    const clean = cleanTx({ ...input, date: input.nextDue }, data);
    const cur = data.recurring.find((r) => r.id === input.id);
    if (cur && cur.lastOpId === ctx.opId) return { id: cur.id };
    const rec = { id: input.id, name, every: input.every, nextDue: clean.date, active: input.active !== false, deleted: !!input.deleted,
      kind: clean.kind, amount: clean.amount, payer: clean.payer, accountId: clean.accountId, category: clean.category, scope: clean.scope, note: clean.note, paymentMethod: clean.paymentMethod,
      version: (cur?.version || 0) + 1, createdAt: cur?.createdAt || ctx.now, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    if (cur) data.recurring[data.recurring.indexOf(cur)] = rec; else data.recurring.push(rec);
    return { id: rec.id };
  };
}

// Record the due payment as a normal entry and move the due date forward.
export function opRecordRecurring(id, txId, ctx) {
  requireCtx(ctx);
  return (data) => {
    const r = (data.recurring || []).find((x) => x.id === id && !x.deleted);
    if (!r) throw new NotFoundError('That recurring payment was not found.');
    if (data.transactions.some((t) => t.id === txId)) return { ...existingResult(data, txId, ctx.opId), recurringId: id };
    const res = opCreateTx({ id: txId, kind: r.kind, amount: r.amount, payer: r.payer, accountId: r.accountId, category: r.category, scope: r.scope, note: r.note || r.name, paymentMethod: r.paymentMethod, date: r.nextDue }, ctx)(data);
    const i = data.recurring.indexOf(r);
    data.recurring[i] = { ...r, nextDue: nextDate(r.nextDue, r.every), lastRecorded: r.nextDue, version: r.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    return { ...res, recurringId: id };
  };
}

// ---------- settling up: one of you pays the other back for shared costs ----------
export const UPI_RE = /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,63}$/;

// Record money one of you paid the other. Either of you can record it; the
// other person is told. A wrong record can be removed (kept as a tombstone).
export function opRecordSettlement(input, ctx) {
  requireCtx(ctx);
  return (data) => {
    data.settlements ||= [];
    const cur = data.settlements.find((s) => s.id === input.id);
    if (cur && cur.lastOpId === ctx.opId) return { id: cur.id, eventIds: [], already: true };
    if (cur && input.deleted) {
      if (cur.deleted) return { id: cur.id, eventIds: [] };
      const i = data.settlements.indexOf(cur);
      data.settlements[i] = { ...cur, deleted: true, version: cur.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
      return { id: cur.id, eventIds: [] };
    }
    if (cur) return { id: cur.id, eventIds: [], already: true };
    const p = [];
    if (!PROFILES.includes(input.from) || input.to !== otherOf(input.from)) p.push('Choose who paid whom.');
    if (!Number.isInteger(input.amount) || input.amount <= 0 || input.amount > MAX_AMOUNT) p.push('Enter an amount above zero.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date || ''))) p.push('Choose the date it was paid.');
    const method = PAYMENT_METHODS.includes(input.method) ? input.method : 'UPI';
    const ref = String(input.ref ?? '').trim();
    if (ref.length > 40) p.push('Keep the reference under 40 characters.');
    const note = String(input.note ?? '').trim();
    if (note.length > 120) p.push('Keep the note under 120 characters.');
    // The accounts the money left and reached. Both or neither: records from
    // before this existed have none, and do not move any balance.
    const moves = !!(input.accountId || input.toAccountId);
    const owns = (id, who) => data.accounts.some((a) => a.id === id && a.owner === who);
    if (moves && !p.length && !(owns(input.accountId, input.from) && owns(input.toAccountId, input.to))) p.push("Choose one of each person's own accounts.");
    if (p.length) throw new ValidationError(p);
    const s = { id: input.id, ...(moves ? { accountId: payAccount(data, input.from, method, input.accountId), toAccountId: payAccount(data, input.to, method, input.toAccountId) } : {}), from: input.from, to: input.to, amount: input.amount, date: input.date, method, ref, note, deleted: false,
      version: 1, createdAt: ctx.now, createdBy: ctx.actor, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    data.settlements.push(s);
    const ev = { id: `evt_${ctx.opId}`, type: 'settle.recorded', settlementId: s.id, txId: null, actor: ctx.actor, at: ctx.now, version: 1, updatedAt: ctx.now,
      notify: true, recipients: [otherOf(ctx.actor)], snapshot: { from: s.from, to: s.to, amount: s.amount, date: s.date, method, ref } };
    data.events.push(ev);
    return { id: s.id, eventIds: [ev.id] };
  };
}

// ---------- gifts: ask your partner for something, they plan, buy and give it ----------
export const GIFT_STATUSES = ['asked', 'planned', 'bought', 'given', 'declined'];

export function cleanLink(link) {
  const v = String(link ?? '').trim();
  if (!v) return '';
  let u;
  try { u = new URL(v); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || v.length > 500) return null;
  return u.href;
}

function giftEvent(type, g, ctx, recipient) {
  return { id: `evt_${ctx.opId}`, type, giftId: g.id, txId: null, actor: ctx.actor, at: ctx.now, version: 1, updatedAt: ctx.now,
    notify: true, recipients: [recipient], snapshot: { name: g.name, price: g.price, link: g.link } };
}

// The person asking creates or edits a request (only while it is still "asked").
export function opAskGift(input, ctx) {
  requireCtx(ctx);
  return (data) => {
    data.gifts ||= [];
    const cur = data.gifts.find((g) => g.id === input.id);
    if (cur && cur.lastOpId === ctx.opId) return { id: cur.id, eventIds: [], already: true };
    if (cur && cur.from !== ctx.actor) throw new ValidationError(['Only the person who asked can change this request.']);
    if (cur && input.deleted) {
      const i = data.gifts.indexOf(cur);
      data.gifts[i] = { ...cur, deleted: true, version: cur.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
      return { id: cur.id, eventIds: [] };
    }
    const p = [];
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 60) p.push('Say what you would like (up to 60 characters).');
    const link = cleanLink(input.link);
    if (link === null) p.push('The product link must start with http:// or https://.');
    const price = input.price ?? 0;
    if (!Number.isInteger(price) || price < 0 || price > MAX_AMOUNT) p.push('Enter a price of zero or more.');
    const note = String(input.note ?? '').trim();
    if (note.length > 200) p.push('Keep the note under 200 characters.');
    if (cur && cur.status !== 'asked') p.push('This request is already being handled, so it cannot be edited.');
    if (p.length) throw new ValidationError(p);
    if (cur) {
      const i = data.gifts.indexOf(cur);
      data.gifts[i] = { ...cur, name, link, price, note, version: cur.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
      return { id: cur.id, eventIds: [] };
    }
    const g = { id: input.id, from: ctx.actor, to: otherOf(ctx.actor), name, link, price, note, status: 'asked', deleted: false, txId: null,
      version: 1, createdAt: ctx.now, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    data.gifts.push(g);
    const ev = giftEvent('gift.asked', g, ctx, g.to);
    data.events.push(ev);
    return { id: g.id, eventIds: [ev.id] };
  };
}

// The person who was asked moves it along. "given" tells the asker; the rest stay quiet.
export function opSetGiftStatus(id, status, ctx) {
  requireCtx(ctx);
  return (data) => {
    const g = (data.gifts || []).find((x) => x.id === id && !x.deleted);
    if (!g) throw new NotFoundError('That gift request was not found.');
    if (g.lastOpId === ctx.opId) return { id, eventIds: [], already: true };
    if (g.to !== ctx.actor) throw new ValidationError(['Only the person who was asked can change this.']);
    if (!['asked', 'planned', 'given', 'declined'].includes(status)) throw new ValidationError(['Unknown gift status.']);
    const i = data.gifts.indexOf(g);
    data.gifts[i] = { ...g, status, version: g.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    if (status !== 'given') return { id, eventIds: [] };
    const ev = giftEvent('gift.given', data.gifts[i], ctx, g.from);
    data.events.push(ev);
    return { id, eventIds: [ev.id] };
  };
}

// Buying records a Gifts expense for the buyer. Its alert is switched off and the
// note stays generic, so the request stays a surprise until it is marked given.
export function opBuyGift(id, txId, { accountId, amount, date, paymentMethod }, ctx) {
  requireCtx(ctx);
  return (data) => {
    const g = (data.gifts || []).find((x) => x.id === id && !x.deleted);
    if (!g) throw new NotFoundError('That gift request was not found.');
    if (data.transactions.some((t) => t.id === txId)) return { id, txId, eventIds: [], already: true };
    if (g.to !== ctx.actor) throw new ValidationError(['Only the person who was asked can buy it.']);
    const res = opCreateTx({ id: txId, kind: 'expense', amount, payer: ctx.actor, accountId, category: 'Gifts', scope: 'Personal', note: 'Gift', paymentMethod, date }, ctx)(data);
    const ev = data.events.find((e) => e.id === res.eventIds[0]);
    if (ev) ev.notify = false;
    const i = data.gifts.indexOf(g);
    data.gifts[i] = { ...g, status: 'bought', txId, version: g.version + 1, updatedAt: ctx.now, updatedBy: ctx.actor, lastOpId: ctx.opId };
    return { id, txId, eventIds: [] };
  };
}

// What the asker is allowed to see: planned and bought look like "asked".
export function giftStatusFor(g, viewer) {
  if (g.from === viewer && (g.status === 'planned' || g.status === 'bought')) return 'asked';
  return g.status;
}
