// Monthly PDF report built from the shared data.

import { Pdf, A4 } from './pdf.js';
import { summarize, byCategory, periodRange, periodLabel, activeTx, accountBalances, monthMoney, dailyTotals } from './money.js';
import { spendingTips, goalPlan } from './insights.js';
import { formatINR, formatDate, formatDateTime } from './util.js';

const C = { ink: '#23253a', muted: '#6b6f86', line: '#e6e8f0', brand: '#5b5bd6', brand2: '#7b6cf6', income: '#3d6fd8', expense: '#d64545', savings: '#1f9d6b', me: '#dff3e6', br: '#fde4ea', tog: '#e8e8fb', soft: '#f6f7fb' };
const M = 40; // page margin
const RIGHT = A4.w - M;
const BOTTOM = A4.h - 50;

export function reportFileName(month) {
  return `Money Buddies report ${month}.pdf`;
}

export function buildMonthlyReport(data, month, { names = { me: 'Koshika', brijesh: 'Brijesh' }, today, now = new Date().toISOString() } = {}) {
  const tz = data.settings.timeZone || 'Asia/Kolkata';
  const pdf = new Pdf();
  const range = periodRange(month, 'month');
  const label = new Date(month + '-15T00:00:00Z').toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  // For a finished month, tips and plans are judged as at its last day.
  const asOf = today && today < range.to ? today : range.to;
  let y = 0;

  const header = (first) => {
    pdf.rect(0, 0, A4.w, first ? 96 : 44, C.brand);
    pdf.text(M, first ? 40 : 28, 'Money Buddies', { size: first ? 22 : 13, bold: true, color: '#ffffff' });
    pdf.text(first ? M : RIGHT, first ? 64 : 28, `Monthly report - ${label}`, { size: first ? 13 : 10, color: '#e8e8ff', align: first ? 'left' : 'right' });
    if (first) pdf.text(RIGHT, 64, `Created ${formatDateTime(now, tz)}`, { size: 9, color: '#e8e8ff', align: 'right' });
    y = first ? 120 : 70;
  };
  const need = (h) => { if (y + h > BOTTOM) { pdf.addPage(); header(false); } };
  const section = (title) => { need(40); pdf.text(M, y, title, { size: 13, bold: true }); y += 8; pdf.line(M, y, RIGHT, y, C.line); y += 16; };

  header(true);

  // Summary boxes
  const all = summarize(data, { view: 'all', ...range });
  const boxes = [['Income', all.income, C.income], ['Expenses', all.expense, C.expense], ['Saved', all.savings, all.savings < 0 ? C.expense : C.savings]];
  const bw = (RIGHT - M - 20) / 3;
  boxes.forEach(([t, v, col], i) => {
    const x = M + i * (bw + 10);
    pdf.rect(x, y, bw, 62, C.soft);
    pdf.text(x + 12, y + 20, t.toUpperCase(), { size: 8, bold: true, color: C.muted });
    pdf.text(x + 12, y + 44, formatINR(v), { size: 17, bold: true, color: col });
  });
  y += 74;
  if (all.savingsRate !== null) { pdf.text(M, y, `You kept ${Math.round(all.savingsRate * 100)}% of income this month.`, { size: 10, color: C.muted }); y += 18; }
  y += 6;

  // By person
  section('By person');
  const cols = [M + 150, M + 270, M + 390, RIGHT];
  ['Income', 'Spent', 'Saved'].forEach((t, i) => pdf.text(cols[i + 1], y, t, { size: 9, bold: true, color: C.muted, align: 'right' }));
  y += 14;
  for (const [view, lbl, fill] of [['me', names.me, C.me], ['brijesh', names.brijesh, C.br], ['together', 'Together (Shared + Home)', C.tog]]) {
    const s = summarize(data, { view, ...range });
    pdf.rect(M, y - 12, RIGHT - M, 22, fill);
    pdf.text(M + 8, y + 2, lbl, { size: 10, bold: true });
    pdf.text(cols[1], y + 2, formatINR(s.income), { size: 10, align: 'right', color: C.income });
    pdf.text(cols[2], y + 2, formatINR(s.expense), { size: 10, align: 'right', color: C.expense });
    pdf.text(cols[3] - 8, y + 2, formatINR(s.savings), { size: 10, align: 'right', color: s.savings < 0 ? C.expense : C.savings });
    y += 26;
  }
  y += 8;

  // What each person had in UPI and cash, first day and last day
  const held = ['me', 'brijesh'].map((who) => [names[who], monthMoney(data, who, month)]).filter(([, m]) => m.set);
  if (held.length) {
    section('Opening and closing balance');
    ['Opening UPI', 'Opening cash', 'Closing UPI', 'Closing cash'].forEach((t, i) => pdf.text(M + 190 + i * ((RIGHT - M - 190) / 3), y, t, { size: 9, bold: true, color: C.muted, align: 'right' }));
    y += 16;
    for (const [name, m] of held) {
      need(20);
      pdf.text(M, y, name, { size: 10, bold: true });
      [m.opening.upi, m.opening.cash, m.closing.upi, m.closing.cash].forEach((v, i) => pdf.text(M + 190 + i * ((RIGHT - M - 190) / 3), y, formatINR(v), { size: 10, align: 'right' }));
      y += 18;
    }
    y += 8;
  }

  // Categories
  const cats = byCategory(data, { view: 'all', ...range });
  if (cats.length) {
    section('Spending by category');
    const max = cats[0].amount;
    for (const c of cats.slice(0, 12)) {
      need(20);
      pdf.text(M, y, c.category, { size: 10 });
      pdf.rect(M + 130, y - 8, 0.0001 + (RIGHT - M - 230) * (c.amount / max), 9, C.expense);
      pdf.text(RIGHT, y, `${formatINR(c.amount)}  ${Math.round((c.amount / all.expense) * 100)}%`, { size: 10, align: 'right' });
      y += 18;
    }
    y += 8;
  }

  // Daily spending
  const days = dailyTotals(data, { view: 'all', ...range });
  if (days.size) {
    section('Daily spending');
    need(110);
    const dim = Number(range.to.slice(8));
    const maxD = Math.max(...[...days.values()].map((d) => d.expense), 1);
    const chartH = 70, slot = (RIGHT - M) / dim;
    for (let d = 1; d <= dim; d++) {
      const iso = `${month}-${String(d).padStart(2, '0')}`;
      const v = days.get(iso)?.expense || 0;
      const h = (v / maxD) * chartH;
      if (v) pdf.rect(M + (d - 1) * slot + 1, y + chartH - h, slot - 2, h, C.brand2);
      if (d === 1 || d % 5 === 0) pdf.text(M + (d - 0.5) * slot, y + chartH + 12, String(d), { size: 7, color: C.muted, align: 'center' });
    }
    y += chartH + 24;
    const spentDays = [...days.values()].filter((d) => d.expense > 0).length;
    const top = [...days.entries()].sort((a, b) => b[1].expense - a[1].expense)[0];
    pdf.text(M, y, `Daily average ${formatINR(Math.round(all.expense / dim))}  -  ${dim - spentDays} no-spend days  -  biggest day ${formatDate(top[0])} (${formatINR(top[1].expense)})`, { size: 9, color: C.muted });
    y += 22;
  }

  // Goals
  const goals = data.goals.filter((g) => !g.deleted);
  if (goals.length) {
    section('Savings goals');
    const bal = accountBalances(data);
    for (const g of goals) {
      const plan = goalPlan(g, data, bal, asOf);
      need(60);
      pdf.text(M, y, g.name, { size: 11, bold: true });
      pdf.text(RIGHT, y, `${formatINR(plan.progress.saved)} of ${formatINR(g.target)} (${plan.progress.pct}%)`, { size: 10, align: 'right' });
      y += 8;
      pdf.rect(M, y, RIGHT - M, 7, C.soft);
      pdf.rect(M, y, 0.0001 + (RIGHT - M) * (plan.progress.pct / 100), 7, C.savings);
      y += 20;
      for (const l of plan.lines.slice(0, 3)) { need(14); y = pdf.para(M + 8, y, `- ${l}`, RIGHT - M - 8, { size: 9, color: C.muted }); }
      y += 8;
    }
  }

  // Tips
  const tips = spendingTips(data, { view: 'all', today: asOf, names, limit: 4 });
  if (tips.length) {
    section('Ways to spend less');
    for (const t of tips) {
      need(40);
      pdf.text(M, y, t.title, { size: 10, bold: true });
      y += 14;
      y = pdf.para(M, y, t.text, RIGHT - M, { size: 9, color: C.muted });
      y += 6;
    }
  }

  // Transactions
  const tx = activeTx(data).filter((t) => t.date >= range.from && t.date <= range.to).sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? -1 : 1) : a.date < b.date ? -1 : 1));
  section(`All entries (${tx.length})`);
  const head = () => {
    for (const [x, t, al] of [[M, 'Date', 'left'], [M + 62, 'Who', 'left'], [M + 130, 'Type', 'left'], [M + 185, 'Category / note', 'left'], [M + 400, 'Marked', 'left'], [RIGHT, 'Amount', 'right']]) pdf.text(x, y, t, { size: 8, bold: true, color: C.muted, align: al });
    y += 14;
  };
  head();
  for (const t of tx) {
    if (y + 16 > BOTTOM) { pdf.addPage(); header(false); head(); }
    const desc = t.kind === 'transfer' ? 'Transfer' : t.note ? `${t.category} - ${t.note}` : t.category;
    pdf.text(M, y, formatDate(t.date).replace(/ \d{4}$/, ''), { size: 9 });
    pdf.text(M + 62, y, names[t.payer], { size: 9 });
    pdf.text(M + 130, y, t.kind, { size: 9, color: C.muted });
    pdf.text(M + 185, y, desc.length > 38 ? desc.slice(0, 37) + '...' : desc, { size: 9 });
    pdf.text(M + 400, y, t.kind === 'transfer' ? '' : t.scope, { size: 9, color: C.muted });
    pdf.text(RIGHT, y, (t.kind === 'expense' ? '-' : t.kind === 'income' ? '+' : '') + formatINR(t.amount), { size: 9, align: 'right', color: t.kind === 'expense' ? C.expense : t.kind === 'income' ? C.income : C.muted });
    y += 4;
    pdf.line(M, y, RIGHT, y, C.line, 0.4);
    y += 12;
  }
  if (!tx.length) { pdf.text(M, y, 'No entries this month.', { size: 10, color: C.muted }); y += 16; }

  // Footer on every page
  const total = pdf.pages.length;
  pdf.pages.forEach((ops, i) => {
    pdf.ops = ops;
    pdf.text(M, A4.h - 24, `Money Buddies - private report for ${names.me} and ${names.brijesh}`, { size: 7, color: C.muted });
    pdf.text(RIGHT, A4.h - 24, `Page ${i + 1} of ${total}`, { size: 7, color: C.muted, align: 'right' });
  });
  return pdf.toBytes();
}
