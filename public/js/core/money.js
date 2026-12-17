// Financial calculations. These read only transactions and accounts.
// Notification events are never read here, so alerts cannot change totals.

export const activeTx = (data) => data.transactions.filter((t) => !t.deleted);

export function viewFilter(view) {
  if (view === 'me' || view === 'brijesh') return (t) => t.payer === view;
  if (view === 'together') return (t) => t.kind !== 'transfer' && (t.scope === 'Shared' || t.scope === 'Home');
  return () => true;
}

export function inRange(t, from, to) {
  return (!from || t.date >= from) && (!to || t.date <= to);
}

export function totals(txs) {
  let income = 0, expense = 0, transfers = 0;
  for (const t of txs) {
    if (t.kind === 'income') income += t.amount;
    else if (t.kind === 'expense') expense += t.amount;
    else if (t.kind === 'transfer') transfers += 1; // moves money, not income or spending
  }
  return { income, expense, savings: income - expense, transfers, savingsRate: income > 0 ? (income - expense) / income : null };
}

export function summarize(data, { view = 'all', from = null, to = null } = {}) {
  const f = viewFilter(view);
  return totals(activeTx(data).filter((t) => f(t) && inRange(t, from, to)));
}

export function byCategory(data, { view = 'all', from = null, to = null, kind = 'expense' } = {}) {
  const f = viewFilter(view);
  const m = new Map();
  for (const t of activeTx(data)) {
    if (t.kind !== kind || !f(t) || !inRange(t, from, to)) continue;
    m.set(t.category, (m.get(t.category) || 0) + t.amount);
  }
  return [...m.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

export function byScope(data, { view = 'all', from = null, to = null } = {}) {
  const f = viewFilter(view);
  const out = { Personal: 0, Shared: 0, Home: 0 };
  for (const t of activeTx(data)) if (t.kind === 'expense' && f(t) && inRange(t, from, to)) out[t.scope] += t.amount;
  return out;
}

// Per-day totals for the calendar. Transfers are excluded, like everywhere else.
export function dailyTotals(data, { view = 'all', from, to } = {}) {
  const f = viewFilter(view);
  const days = new Map();
  for (const t of activeTx(data)) {
    if (t.kind === 'transfer' || !f(t) || !inRange(t, from, to)) continue;
    const d = days.get(t.date) || { expense: 0, income: 0, count: 0, byPayer: { me: 0, brijesh: 0 } };
    if (t.kind === 'expense') { d.expense += t.amount; d.byPayer[t.payer] += t.amount; } else d.income += t.amount;
    d.count += 1;
    days.set(t.date, d);
  }
  return days;
}

// Weeks (Mon-Sun) covering a month; null for padding days outside it.
export function monthGrid(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= days; d++) cells.push(`${monthKey}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

// ---------- periods ----------

export function periodOf(date, period) {
  const y = date.slice(0, 4), m = Number(date.slice(5, 7));
  if (period === 'year') return y;
  if (period === 'quarter') return `${y}-Q${Math.ceil(m / 3)}`;
  return date.slice(0, 7);
}

export function periodRange(key, period) {
  if (period === 'year') return { from: `${key}-01-01`, to: `${key}-12-31` };
  if (period === 'quarter') {
    const [y, q] = key.split('-Q');
    const sm = (Number(q) - 1) * 3 + 1;
    const em = sm + 2;
    return { from: `${y}-${String(sm).padStart(2, '0')}-01`, to: `${y}-${String(em).padStart(2, '0')}-${lastDay(Number(y), em)}` };
  }
  const [y, m] = key.split('-').map(Number);
  return { from: `${key}-01`, to: `${key}-${lastDay(y, m)}` };
}

function lastDay(y, m) {
  return String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
}

export function previousPeriod(key, period) {
  if (period === 'year') return String(Number(key) - 1);
  if (period === 'quarter') {
    let [y, q] = key.split('-Q').map(Number);
    q -= 1; if (q === 0) { q = 4; y -= 1; }
    return `${y}-Q${q}`;
  }
  let [y, m] = key.split('-').map(Number);
  m -= 1; if (m === 0) { m = 12; y -= 1; }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function periodLabel(key, period) {
  if (period === 'year') return key;
  if (period === 'quarter') return key.replace('-', ' ');
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function series(data, { view = 'all', period = 'month', count = 6, today }) {
  const keys = [];
  let k = periodOf(today, period);
  for (let i = 0; i < count; i++) { keys.unshift(k); k = previousPeriod(k, period); }
  return keys.map((key) => ({ key, label: periodLabel(key, period), ...summarize(data, { view, ...periodRange(key, period) }) }));
}

// ---------- balances and savings ----------

export function accountBalances(data) {
  const bal = new Map(data.accounts.map((a) => [a.id, a.openingBalance || 0]));
  for (const t of activeTx(data)) {
    if (t.kind === 'expense') bal.set(t.accountId, (bal.get(t.accountId) || 0) - t.amount);
    else if (t.kind === 'income') bal.set(t.accountId, (bal.get(t.accountId) || 0) + t.amount);
    else if (t.kind === 'transfer') {
      bal.set(t.accountId, (bal.get(t.accountId) || 0) - t.amount);
      bal.set(t.toAccountId, (bal.get(t.toAccountId) || 0) + t.amount);
    }
  }
  return bal;
}

export const MILESTONES = [25, 50, 75, 100];

export function goalProgress(goal, balances) {
  const saved = goal.accountIds.reduce((s, id) => s + Math.max(0, balances.get(id) || 0), 0);
  const pct = goal.target > 0 ? Math.min(100, Math.floor((saved / goal.target) * 100)) : 0;
  const reached = MILESTONES.filter((m) => pct >= m);
  const next = MILESTONES.find((m) => pct < m) || null;
  const toNext = next ? Math.max(0, Math.ceil((goal.target * next) / 100) - saved) : 0;
  return { saved, pct, reached, next, toNext };
}

// ---------- budgets ----------
// Budget for a view: one person's, Together's, or everyone's (all three added up).
export function budgetFor(data, view) {
  const owners = view === 'all' ? ['me', 'brijesh', 'together'] : [view];
  const out = { total: 0, categories: {}, set: false };
  for (const b of data.budgets || []) {
    if (!owners.includes(b.owner)) continue;
    out.set = out.set || b.total > 0 || Object.keys(b.categories || {}).length > 0;
    out.total += b.total || 0;
    for (const [k, v] of Object.entries(b.categories || {})) out.categories[k] = (out.categories[k] || 0) + v;
  }
  return out;
}

// Who looks after each Together category in a month: the latest month set on or
// before it. Returns { map: {category: 'me'|'brijesh'}, from: 'YYYY-MM' | null }.
export function assignFor(data, monthKey) {
  const b = (data.budgets || []).find((x) => x.id === 'together');
  const keys = Object.keys(b?.assign || {}).filter((k) => k <= monthKey).sort();
  const from = keys.at(-1) || null;
  return { map: from ? { ...b.assign[from] } : {}, from };
}

// Together spending in one category, split by who paid.
export function togetherSpentBy(data, category, { from, to }) {
  const f = viewFilter('together');
  const out = { me: 0, brijesh: 0 };
  for (const t of activeTx(data)) if (t.kind === 'expense' && t.category === category && f(t) && inRange(t, from, to)) out[t.payer] = (out[t.payer] || 0) + t.amount;
  return out;
}

// How this month is going against the budget. pct is 0..n (1 = 100%).
export function budgetStatus(data, view, monthKey) {
  const b = budgetFor(data, view);
  const range = periodRange(monthKey, 'month');
  const spent = summarize(data, { view, ...range }).expense;
  const byCat = new Map(byCategory(data, { view, ...range }).map((c) => [c.category, c.amount]));
  const rows = Object.entries(b.categories).map(([category, limit]) => {
    const s = byCat.get(category) || 0;
    return { category, limit, spent: s, left: limit - s, pct: limit ? s / limit : 0 };
  }).sort((x, y) => y.pct - x.pct);
  return { set: b.set, total: b.total, spent, left: b.total - spent, pct: b.total ? spent / b.total : 0, rows };
}

// Balance of the accounts a view owns (everyone = all accounts).
export function totalBalance(data, view) {
  const bal = accountBalances(data);
  return data.accounts.filter((a) => !a.archived && (view === 'all' || a.owner === view)).reduce((s, a) => s + (bal.get(a.id) || 0), 0);
}

// Recurring payments due within `days` days (or overdue).
export function dueRecurring(data, today, days = 7) {
  const end = new Date(today + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + days);
  const lim = end.toISOString().slice(0, 10);
  return (data.recurring || []).filter((r) => !r.deleted && r.active && r.nextDue <= lim).sort((a, b) => (a.nextDue < b.nextDue ? -1 : 1));
}
