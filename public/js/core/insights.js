// Plain, rule-based suggestions from the couple's own entries.
// No AI: every number shown can be traced back to transactions.

import { activeTx, viewFilter, inRange, periodOf, periodRange, previousPeriod, summarize, goalProgress } from './money.js';
import { formatINR } from './util.js';

// Categories we never suggest cutting.
export const ESSENTIAL = new Set(['Rent', 'Bills & utilities', 'Health', 'Education', 'EMI', 'Insurance']);

const daysIn = (monthKey) => Number(periodRange(monthKey, 'month').to.slice(8));
const roundUp = (paise, step = 10000) => Math.ceil(paise / step) * step; // to the next ₹100

function categoryTotals(data, view, from, to) {
  const f = viewFilter(view);
  const m = new Map();
  for (const t of activeTx(data)) {
    if (t.kind !== 'expense' || !f(t) || !inRange(t, from, to)) continue;
    m.set(t.category, (m.get(t.category) || 0) + t.amount);
  }
  return m;
}

// Average per month over the last `n` full months (months with no entries count as 0).
function pastMonths(today, n) {
  const keys = [];
  let k = previousPeriod(periodOf(today, 'month'), 'month');
  for (let i = 0; i < n; i++) { keys.push(k); k = previousPeriod(k, 'month'); }
  return keys;
}

function avgCategory(data, view, today, n = 3) {
  const keys = pastMonths(today, n);
  const sum = new Map();
  let active = 0;
  for (const k of keys) {
    const r = periodRange(k, 'month');
    const m = categoryTotals(data, view, r.from, r.to);
    if (m.size) active++;
    for (const [c, v] of m) sum.set(c, (sum.get(c) || 0) + v);
  }
  const out = new Map();
  if (!active) return out;
  for (const [c, v] of sum) out.set(c, Math.round(v / active));
  return out;
}

export function averageMonthlySavings(data, view, today, n = 3) {
  const keys = pastMonths(today, n);
  let total = 0, active = 0;
  for (const k of keys) {
    const s = summarize(data, { view, ...periodRange(k, 'month') });
    if (s.income || s.expense) { total += s.savings; active++; }
  }
  if (active) return { amount: Math.round(total / active), months: active, basis: 'past' };
  // No history yet: project this month so far.
  const cur = periodOf(today, 'month');
  const s = summarize(data, { view, ...periodRange(cur, 'month') });
  const day = Number(today.slice(8));
  if (!s.income && !s.expense) return { amount: 0, months: 0, basis: 'none' };
  return { amount: Math.round(s.income - (s.expense / day) * daysIn(cur)), months: 0, basis: 'this-month' };
}

/**
 * Tips to reduce spending for the current month.
 * Returns up to `limit` items: { id, title, text, tone }.
 */
export function spendingTips(data, { view = 'all', today, names = { me: 'Koshika', brijesh: 'Brijesh' }, limit = 4 }) {
  const tips = [];
  const month = periodOf(today, 'month');
  const r = periodRange(month, 'month');
  const day = Number(today.slice(8));
  const dim = daysIn(month);
  const f = viewFilter(view);
  const tx = activeTx(data).filter((t) => t.kind === 'expense' && f(t) && inRange(t, r.from, today));
  const spent = tx.reduce((s, t) => s + t.amount, 0);
  const cur = categoryTotals(data, view, r.from, today);
  const avg = avgCategory(data, view, today);

  // 1. Categories heading above their usual level.
  if (day >= 5) {
    for (const [cat, amt] of cur) {
      const usual = avg.get(cat);
      if (!usual || ESSENTIAL.has(cat)) continue;
      // One-off payments (a single big purchase) are not a pace: only project
      // categories with several entries this month.
      const n = tx.filter((t) => t.category === cat).length;
      const projected = n >= 3 ? Math.round((amt / day) * dim) : amt;
      if (projected > usual * 1.2 && projected - usual >= 50000) {
        const weekly = roundUp(Math.max(0, usual - amt) / Math.max(1, (dim - day) / 7));
        tips.push({
          id: `up-${cat}`, tone: 'warn', score: projected - usual,
          title: `${cat} is running high`,
          text: `${n >= 3 ? `At this pace ${cat} will reach about` : `${cat} is already at`} ${formatINR(projected)} this month, ${formatINR(projected - usual)} more than your usual ${formatINR(usual)}. ` +
            (amt < usual ? `Keep it under ${formatINR(weekly)} a week for the rest of the month to stay normal.` : `It is already past the usual amount, so pause non-essential ${cat.toLowerCase()} spending this month.`),
        });
      }
    }
  }

  // 2. One category taking a big share.
  if (spent >= 200000) {
    const [topCat, topAmt] = [...cur.entries()].sort((a, b) => b[1] - a[1])[0] || [];
    if (topCat && !ESSENTIAL.has(topCat) && topAmt / spent >= 0.35) {
      const tenPct = roundUp(topAmt * 0.1);
      tips.push({
        id: `share-${topCat}`, tone: 'info', score: topAmt * 0.3,
        title: `${topCat} is ${Math.round((topAmt / spent) * 100)}% of spending`,
        text: `${formatINR(topAmt)} of ${formatINR(spent)} this month went to ${topCat}. Cutting it by 10% saves about ${formatINR(tenPct)} a month (${formatINR(tenPct * 12)} a year).`,
      });
    }
  }

  // 3. Many small payments.
  const small = new Map();
  for (const t of tx) if (t.amount <= 30000) { const s = small.get(t.category) || { n: 0, sum: 0 }; s.n++; s.sum += t.amount; small.set(t.category, s); }
  for (const [cat, s] of small) {
    if (s.n >= 8 && !ESSENTIAL.has(cat)) {
      tips.push({
        id: `small-${cat}`, tone: 'info', score: s.sum * 0.5,
        title: `Small ${cat} payments add up`,
        text: `${s.n} payments of ₹300 or less in ${cat} came to ${formatINR(s.sum)} this month. Planning these as one weekly purchase usually cuts the total.`,
      });
    }
  }

  // 4. Weekend vs weekday spending (needs at least two weeks of data this month).
  if (day >= 14) {
    let we = 0, wd = 0, weDays = 0, wdDays = 0;
    for (let d = 1; d <= day; d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
      const amt = tx.filter((t) => t.date === iso).reduce((s, t) => s + t.amount, 0);
      if (dow === 0 || dow === 6) { we += amt; weDays++; } else { wd += amt; wdDays++; }
    }
    const weAvg = weDays ? we / weDays : 0, wdAvg = wdDays ? wd / wdDays : 0;
    if (wdAvg > 0 && weAvg > wdAvg * 1.5 && weAvg - wdAvg >= 30000) {
      tips.push({
        id: 'weekend', tone: 'info', score: (weAvg - wdAvg) * 8,
        title: 'Weekends cost more',
        text: `You spend about ${formatINR(Math.round(weAvg / 100) * 100)} a day on weekends against ${formatINR(Math.round(wdAvg / 100) * 100)} on weekdays. Fixing a weekend budget of ${formatINR(roundUp(wdAvg * 2 * 1.2))} would save around ${formatINR(roundUp((weAvg - wdAvg * 1.2) * 8))} a month.`,
      });
    }
  }

  // 5. Savings rate.
  const s = summarize(data, { view, from: r.from, to: today });
  if (s.income > 0 && s.savings / s.income < 0.2) {
    const cap = Math.round(s.income * 0.8);
    tips.push({
      id: 'rate', tone: 'warn', score: cap,
      title: `You kept ${Math.max(0, Math.round((s.savings / s.income) * 100))}% of income`,
      text: `To save 20% of this month's income (${formatINR(s.income)}), keep total spending under ${formatINR(cap)}. That leaves ${formatINR(Math.max(0, cap - s.expense))} for the rest of the month.`,
    });
  }

  // 6. Who is paying the shared and home costs.
  if (view === 'all' || view === 'together') {
    const shared = activeTx(data).filter((t) => t.kind === 'expense' && (t.scope === 'Shared' || t.scope === 'Home') && inRange(t, r.from, today));
    const by = { me: 0, brijesh: 0 };
    for (const t of shared) by[t.payer] += t.amount;
    const tot = by.me + by.brijesh;
    if (tot >= 100000) {
      const lead = by.me >= by.brijesh ? 'me' : 'brijesh';
      const share = by[lead] / tot;
      if (share >= 0.65) {
        const other = lead === 'me' ? 'brijesh' : 'me';
        tips.push({
          id: 'split', tone: 'info', score: 1,
          title: `${names[lead]} paid ${Math.round(share * 100)}% of shared costs`,
          text: `Shared and Home costs this month: ${names[lead]} ${formatINR(by[lead])}, ${names[other]} ${formatINR(by[other])}. ${names[other]} could cover the next few shared bills to balance it.`,
        });
      }
    }
  }

  tips.sort((a, b) => b.score - a.score);
  return tips.slice(0, limit);
}

// Months from the current month to the target month, inclusive of the target.
export function monthsUntil(today, targetMonth) {
  const [y1, m1] = periodOf(today, 'month').split('-').map(Number);
  const [y2, m2] = targetMonth.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}

/**
 * A plan to reach a savings goal.
 * Returns { progress, remaining, monthsLeft, needPerMonth, avgSaving, gap, etaMonths, status, cuts, lines }.
 */
export function goalPlan(goal, data, balances, today) {
  const progress = goalProgress(goal, balances);
  const remaining = Math.max(0, goal.target - progress.saved);
  const view = goal.owner === 'together' ? 'all' : goal.owner;
  const avg = averageMonthlySavings(data, view, today);
  const lines = [];
  const plan = { progress, remaining, avgSaving: avg.amount, avgBasis: avg.basis, monthsLeft: null, needPerMonth: null, gap: 0, etaMonths: null, status: 'reached', cuts: [], lines };
  if (remaining === 0) { lines.push('Goal reached. Well done.'); return plan; }

  if (avg.amount > 0) plan.etaMonths = Math.ceil(remaining / avg.amount);

  if (goal.targetMonth) {
    const ml = monthsUntil(today, goal.targetMonth);
    plan.monthsLeft = ml;
    if (ml <= 0) {
      plan.status = 'overdue';
      lines.push(`The target month has passed and ${formatINR(remaining)} is still needed. Pick a new target month.`);
      return plan;
    }
    plan.needPerMonth = Math.ceil(remaining / ml);
    plan.gap = Math.max(0, plan.needPerMonth - Math.max(0, avg.amount));
    plan.status = plan.gap === 0 ? 'on-track' : 'short';
    lines.push(`Save ${formatINR(plan.needPerMonth)} a month for ${ml} month${ml === 1 ? '' : 's'} to reach it by the target.`);
  } else {
    plan.status = avg.amount > 0 ? 'no-date' : 'short';
  }

  if (avg.basis === 'none') lines.push('Add your income and expenses for a month to get a savings estimate.');
  else lines.push(`${avg.basis === 'past' ? `Over the last ${avg.months} month${avg.months === 1 ? '' : 's'}` : 'This month so far'} you saved about ${formatINR(Math.max(0, avg.amount))} a month${avg.amount < 0 ? ' (spending was more than income)' : ''}.`);

  if (plan.status === 'on-track') lines.push('That is enough. Move the money into the linked account each month so progress shows here.');
  if (!goal.targetMonth && plan.etaMonths) lines.push(`At that rate you reach it in about ${plan.etaMonths} month${plan.etaMonths === 1 ? '' : 's'}. Set a target month to get a monthly plan.`);

  // Suggest cuts from non-essential categories to close the gap (or to speed up if no date).
  const want = plan.status === 'short' ? (plan.gap || Math.ceil(remaining / 12)) : 0;
  if (want > 0) {
    const usual = [...avgCategory(data, view, today).entries()].filter(([c]) => !ESSENTIAL.has(c)).sort((a, b) => b[1] - a[1]);
    let left = want;
    for (const [cat, amt] of usual) {
      if (left <= 0) break;
      const cut = Math.min(left, roundUp(amt * 0.3));
      if (cut < 10000) continue;
      plan.cuts.push({ category: cat, usual: amt, cut });
      left -= cut;
    }
    if (plan.cuts.length) {
      lines.push(`To ${plan.status === 'short' && goal.targetMonth ? `find the extra ${formatINR(want)} a month` : 'get there faster'}: ` +
        plan.cuts.map((c) => `spend ${formatINR(c.cut)} less on ${c.category} (usually ${formatINR(c.usual)})`).join(', ') + '.');
      if (left > 0) lines.push(`That still leaves ${formatINR(left)} a month. Consider a later target month or adding income.`);
    } else if (plan.status === 'short') {
      lines.push(goal.targetMonth ? `You need ${formatINR(plan.gap)} more a month than you save now. A later target month or extra income would close the gap.` : 'Record a few months of spending to get cut suggestions.');
    }
  }
  return plan;
}
