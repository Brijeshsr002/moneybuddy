// Small view helpers: mascots, icons, formatting snippets.

import { escapeHtml as h, formatINR } from './core/util.js';

// Person avatars: a coloured circle with the first letter of the name.
let NAMES = { me: 'Koshika', brijesh: 'Brijesh' };
export function setNames(n) { NAMES = { ...NAMES, ...n }; }

export function mascot(profile, size = 40) {
  if (profile === 'together' || profile === 'all') {
    const s = Math.round(size * 0.74);
    return `<span class="mascot-pair" style="--s:${s}px">${mascot('me', s)}${mascot('brijesh', s)}</span>`;
  }
  const p = profile === 'brijesh' ? 'brijesh' : 'me';
  const letter = (NAMES[p] || '?').trim().charAt(0).toUpperCase();
  return `<span class="mascot avatar av-${p}" style="--s:${size}px" aria-hidden="true">${h(letter)}</span>`;
}

// App logo: two linked coins on the accent colour.
export function logo(size = 32) {
  return `<svg class="logo" width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect width="32" height="32" rx="9" fill="var(--accent)"/><g stroke="var(--on)" stroke-width="2.4"><circle cx="12.6" cy="16" r="6"/><circle cx="19.4" cy="16" r="6"/></g></svg>`;
}

const ICONS = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  fuel: '<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M2.5 21h13M7 7h4v4H7zM14 12h2a2 2 0 0 1 2 2v3a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  out: '<path d="M12 19V5M5 12l7 7 7-7"/>',
  in: '<path d="M12 5v14M5 12l7-7 7 7"/>',
  swap: '<path d="M7 7h13l-3-3M17 17H4l3 3"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18M16 15h2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  save: '<path d="M12 3v12M7 10l5 5 5-5M4 19h16"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  pie: '<path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M15 3.3A9 9 0 0 1 20.7 9H15z"/>',
  gauge: '<path d="M3.5 17a9 9 0 1 1 17 0"/><path d="M12 17l4-5"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  bank: '<path d="M3 10l9-6 9 6M5 10v8M19 10v8M9.7 10v8M14.3 10v8M3 20h18"/>',
  alert: '<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  settle: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>',
  gift: '<rect x="3" y="8" width="18" height="13" rx="2"/><path d="M3 12h18M12 8v13"/><path d="M12 8c-1.5-3.5-6-4-6-1.5S9.5 8 12 8c2.5 0 6 .5 6-1.5S13.5 4.5 12 8z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  filter: '<path d="M3 5h18l-7 8.5V19l-4 2v-7.5z"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/><path d="M14 10l2 2-2 2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
};

export function icon(name, size = 22) {
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

export function money(paise, cls = '') {
  return `<span class="amt ${cls}">${h(formatINR(paise))}</span>`;
}

export function kindIcon(kind) {
  return kind === 'income' ? icon('in', 18) : kind === 'transfer' ? icon('swap', 18) : icon('out', 18);
}

export function progressBar(pct, milestones = [25, 50, 75, 100]) {
  const dots = milestones.map((m) => `<span class="ms ${pct >= m ? 'on' : ''}" style="left:${m}%" title="${m}%"></span>`).join('');
  return `<div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><div class="fill" style="width:${pct}%"></div>${dots}</div>`;
}

// Grouped bar chart (income vs expenses) with savings labels, as inline SVG.
// Shared SVG gradients. Colours come from CSS variables, so every palette works.
const GRADS = `<defs>
  <linearGradient id="g-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent);stop-opacity:.35"/><stop offset="1" style="stop-color:var(--accent);stop-opacity:0"/></linearGradient>
  <linearGradient id="g-line" x1="0" y1="0" x2="1" y2="0"><stop offset="0" style="stop-color:var(--accent)"/><stop offset="1" style="stop-color:var(--accent)"/></linearGradient>
  <linearGradient id="g-bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--accent)"/><stop offset="1" style="stop-color:var(--accent)"/></linearGradient>
  <linearGradient id="g-in" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--income)"/><stop offset="1" style="stop-color:var(--income)"/></linearGradient>
  <linearGradient id="g-out" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--k8)"/><stop offset="1" style="stop-color:var(--k8)"/></linearGradient>
</defs>`;

// Hover/tap overlay text: first line is the title, the rest are rows.
const tip = (...lines) => `data-tip="${lines.flat(Infinity).filter(Boolean).map((l) => h(String(l).replace(/\n/g, ' '))).join('&#10;')}"`;
// What the money went on: '#Spent on' starts a list, '• ' marks each entry.
const clean = (x) => String(x).replace(/\s+/g, ' ').trim();
function onLines(items, more, head = 'Spent on') {
  if (!items?.length) return [];
  return [`#${head}`, ...items.map((it) => `• ${clean(it.label)}  ${formatINR(it.amount)}`), more ? `• and ${more} more` : ''];
}

// Bar with only the top corners rounded.
function topBar(x, y, w, hgt, r = 7) {
  if (hgt <= 0) return '';
  r = Math.min(r, w / 2, hgt);
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}

export function barChart(rows) {
  const W = 640, H = 250, padL = 8, padB = 30, padT = 26;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.income, r.expense)));
  const n = rows.length;
  const slot = (W - padL * 2) / n;
  const bw = Math.min(26, slot / 3.2);
  const y = (v) => H - padB - ((H - padB - padT) * v) / max;
  let bars = '';
  rows.forEach((r, i) => {
    const x = padL + slot * i + slot / 2;
    bars += `<g class="bar-g" ${tip(r.label, `Earned  ${formatINR(r.income)}`, `Spent  ${formatINR(r.expense)}`, `${r.savings < 0 ? 'Overspent' : 'Saved'}  ${formatINR(Math.abs(r.savings || 0))}`, onLines(r.items, r.more, 'Biggest spending'))}><rect class="hit" x="${x - slot / 2}" y="0" width="${slot}" height="${H - padB}"/><path d="${topBar(x - bw - 3, y(r.income), bw, H - padB - y(r.income))}" fill="url(#g-in)" class="bar-income"/>`;
    bars += `<path d="${topBar(x + 3, y(r.expense), bw, H - padB - y(r.expense))}" fill="url(#g-out)" class="bar-expense"/></g>`;
    bars += `<text x="${x}" y="${H - 9}" text-anchor="middle" class="axis">${h(r.label)}</text>`;
    const sv = r.savings;
    if (sv) bars += `<text x="${x}" y="${Math.min(y(r.income), y(r.expense)) - 8}" text-anchor="middle" class="sv ${sv < 0 ? 'neg' : 'pos'}">${sv > 0 ? '+' : ''}${h(shortINR(sv))}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Income and expenses by period">${GRADS}
    <line x1="0" x2="${W}" y1="${H - padB}" y2="${H - padB}" class="baseline"/>${bars}</svg>`;
}

export function shortINR(paise) {
  const r = paise / 100;
  const a = Math.abs(r);
  const s = r < 0 ? '-' : '';
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(1)}k`;
  return `${s}₹${Math.round(a)}`;
}

// ---------- dashboard charts (inline SVG, no libraries) ----------
export const CAT_COLORS = ['var(--k1)', 'var(--k2)', 'var(--k3)', 'var(--k4)', 'var(--k5)', 'var(--k6)', 'var(--k7)', 'var(--k8)'];

// Smooth line through points without overshooting (cumulative data stays rising).
function smooth(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2;
    d += `C${mx.toFixed(1)},${y0.toFixed(1)} ${mx.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

// Cumulative spending through the month: this month (gradient line) vs last month (dashed).
export function trendChart({ cur, prev, days, detail = [], month = '', prevMonth = 'Last month' }) {
  const W = 640, H = 240, pl = 52, pr = 16, pt = 18, pb = 30;
  const max = Math.max(1, ...cur, ...prev) * 1.08;
  const x = (i) => pl + ((W - pl - pr) * i) / Math.max(1, days - 1);
  const y = (v) => H - pb - ((H - pb - pt) * v) / max;
  const pts = (arr) => arr.map((v, i) => [x(i), y(v)]);
  let grid = '';
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4;
    grid += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${pl - 10}" y="${y(v) + 4}" text-anchor="end" class="axis">${h(shortINR(v))}</text>`;
  }
  const ticks = [1, 5, 10, 15, 20, 25, days].filter((d, i, a) => d <= days && a.indexOf(d) === i)
    .map((d) => `<text x="${x(d - 1)}" y="${H - 9}" text-anchor="middle" class="axis">${d}</text>`).join('');
  const cp = pts(cur);
  const line = smooth(cp);
  const area = cp.length > 1 ? `<path class="t-area" fill="url(#g-area)" d="${line}L${cp.at(-1)[0]},${H - pb}L${cp[0][0]},${H - pb}Z"/>` : '';
  const lastP = cp.at(-1);
  const last = lastP ? `<line x1="${lastP[0]}" x2="${lastP[0]}" y1="${lastP[1]}" y2="${H - pb}" class="t-guide"/><circle class="t-halo" cx="${lastP[0]}" cy="${lastP[1]}" r="11"/><circle class="t-dot" cx="${lastP[0]}" cy="${lastP[1]}" r="5.5"/>
    <g class="t-tip"><rect x="${Math.min(lastP[0] - 34, W - pr - 68)}" y="${Math.max(2, lastP[1] - 38)}" width="68" height="24" rx="8"/><text x="${Math.min(lastP[0], W - pr - 34)}" y="${Math.max(2, lastP[1] - 38) + 16}" text-anchor="middle">${h(shortINR(cur.at(-1)))}</text></g>` : '';
  const colW = (W - pl - pr) / Math.max(1, days - 1);
  let hits = '';
  for (let i = 0; i < days; i++) {
    const c = cur[i], p = prev[i];
    if (c === undefined && p === undefined) continue;
    const dayAdd = c !== undefined ? c - (i ? cur[i - 1] : 0) : undefined;
    const cy = c !== undefined ? y(c) : y(p);
    hits += `<g class="t-hit" ${tip(month ? `${i + 1} ${month}` : `Day ${i + 1}`, c !== undefined ? [`Spent that day  ${formatINR(dayAdd || 0)}`, detail[i] ? `Earned that day  ${formatINR(detail[i].income)}` : '', onLines(detail[i]?.items, detail[i]?.more), '#Month so far', `Spent so far  ${formatINR(c)}`] : '', p !== undefined ? `${prevMonth} by this day  ${formatINR(p)}` : '')}><rect class="hit" x="${x(i) - colW / 2}" y="${pt}" width="${colW}" height="${H - pb - pt}"/><line class="h-guide" x1="${x(i)}" x2="${x(i)}" y1="${pt}" y2="${H - pb}"/><circle class="h-dot" cx="${x(i)}" cy="${cy}" r="5"/></g>`;
  }
  return `<svg class="chart trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Spending so far this month compared with last month">${GRADS}
    ${grid}${ticks}${prev.length ? `<path class="t-prev" d="${smooth(pts(prev))}"/>` : ''}${area}${cur.length ? `<path class="t-cur" stroke="url(#g-line)" d="${line}"/>` : ''}${last}${hits}</svg>`;
}

// Donut of category totals, with small gaps between slices. items: [{ label, amount }].
export function donut(items, centerTop, centerBottom) {
  const total = items.reduce((s, i) => s + i.amount, 0);
  const R = 60, C = 2 * Math.PI * R, GAP = items.length > 1 ? 3 : 0;
  let at = 0;
  const segs = total ? items.map((it, i) => {
    const len = (it.amount / total) * C;
    const seg = `<circle class="d-seg" r="${R}" cx="80" cy="80" fill="none" stroke="${CAT_COLORS[i % CAT_COLORS.length]}" stroke-width="18" stroke-dasharray="${Math.max(0.6, len - GAP).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}" ${tip(it.label, `Spent  ${formatINR(it.amount)}`, `Share  ${Math.round((it.amount / total) * 100)}%`, onLines(it.items, it.more, 'Biggest entries'))}/>`;
    at += len;
    return seg;
  }).join('') : '';
  return `<svg class="donut" viewBox="0 0 160 160" role="img" aria-label="Spending by category">
    <circle r="${R}" cx="80" cy="80" fill="none" class="d-track" stroke-width="18"/>
    <circle r="44" cx="80" cy="80" class="d-hole"/>
    <g transform="rotate(-90 80 80)">${segs}</g>
    <text x="80" y="78" text-anchor="middle" class="d-top">${h(centerTop)}</text><text x="80" y="96" text-anchor="middle" class="d-bot">${h(centerBottom)}</text></svg>`;
}

// Simple single-series bars (weekly spending).
export function simpleBars(rows) {
  const W = 640, H = 210, pb = 28, pt = 24;
  const max = Math.max(1, ...rows.map((r) => r.amount));
  const slot = W / rows.length, bw = Math.min(38, slot * 0.5);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Spending by week">${GRADS}${rows.map((r, i) => {
    const bh = ((H - pb - pt) * r.amount) / max, x = slot * i + slot / 2;
    const now = i === rows.length - 1;
    return `<g class="sb-g" ${tip(r.label, `Spent  ${formatINR(r.amount)}`, r.income !== undefined ? `Earned  ${formatINR(r.income)}` : '', onLines(r.items, r.more))}><rect class="hit" x="${slot * i}" y="0" width="${slot}" height="${H - pb}"/><path d="${topBar(x - bw / 2, pt, bw, H - pb - pt, 9)}" class="bar-track"/><path d="${topBar(x - bw / 2, H - pb - bh, bw, Math.max(0, bh), 9)}" fill="${now ? 'url(#g-bar)' : ''}" class="bar-week ${now ? 'now' : ''}"/></g>
      <text x="${x}" y="${H - pb - bh - 7}" text-anchor="middle" class="sv">${r.amount ? h(shortINR(r.amount)) : ''}</text><text x="${x}" y="${H - 9}" text-anchor="middle" class="axis">${h(r.label)}</text>`;
  }).join('')}</svg>`;
}

// ---------- chart overlay (hover on desktop, tap on phone) ----------
export function initChartTips() {
  if (window.__chartTips) return; window.__chartTips = true;
  const box = document.createElement('div');
  box.className = 'chart-tip'; box.setAttribute('role', 'status'); box.hidden = true;
  document.body.appendChild(box);
  let cur = null;
  const show = (el, ev) => {
    if (cur !== el) {
      cur?.classList.remove('tip-on'); cur = el; el.classList.add('tip-on');
      const [title, ...rows] = el.getAttribute('data-tip').split('\n');
      box.replaceChildren();
      const b = document.createElement('b'); b.textContent = title; box.appendChild(b);
      rows.forEach((r) => { if (r.startsWith('#')) { const hd = document.createElement('p'); hd.textContent = r.slice(1); box.appendChild(hd); return; } const [k, v] = r.split('  '); const d = document.createElement('div'); if (k.startsWith('• ')) d.className = 'ti'; const sk = document.createElement('span'); sk.textContent = k; d.appendChild(sk); if (v !== undefined) { const sv = document.createElement('strong'); sv.textContent = v; d.appendChild(sv); } box.appendChild(d); });
      // Keep it above whatever is open (a modal dialog sits in the top layer).
      const host = el.closest('dialog[open]') || document.body;
      if (box.parentNode !== host) host.appendChild(box);
      box.hidden = false;
    }
    const w = box.offsetWidth, hh = box.offsetHeight;
    let left = ev.clientX + 14, top = ev.clientY - hh - 12;
    if (left + w > innerWidth - 8) left = ev.clientX - w - 14;
    if (top < 8) top = ev.clientY + 18;
    box.style.transform = `translate(${Math.max(8, left)}px, ${top}px)`;
  };
  const hide = () => { cur?.classList.remove('tip-on'); cur = null; box.hidden = true; };
  document.addEventListener('pointermove', (e) => { const el = e.target.closest?.('[data-tip]'); if (el) show(el, e); else if (e.pointerType === 'mouse') hide(); }, { passive: true });
  document.addEventListener('pointerdown', (e) => { const el = e.target.closest?.('[data-tip]'); if (el) show(el, e); else hide(); }, { passive: true });
  document.documentElement.addEventListener('mouseleave', hide);
  addEventListener('scroll', hide, { passive: true, capture: true });
  addEventListener('hashchange', hide);
}

// ---------- vehicle drawings ----------
const wh=(x,r=19)=>`<circle cx="${x}" cy="78" r="${r}" fill="var(--v1)"/><circle cx="${x}" cy="78" r="${r*.5}" fill="var(--v5)"/><circle cx="${x}" cy="78" r="3" fill="var(--v1)"/>`;
const PIC=[
`<path d="M112 26L124 72" stroke="var(--v5)" stroke-width="6"/><path d="M20 66Q18 42 44 42H76Q84 44 86 60H100Q104 40 104 24L116 22Q124 44 122 64Q112 58 106 72H48Q40 58 20 66Z" fill="var(--v3)"/><path d="M20 66Q40 58 48 72H106Q108 66 112 63H86L80 56H22Z" fill="var(--v4)"/><path d="M32 34H76Q84 36 80 43H34Q26 38 32 34Z" fill="var(--v1)"/><path d="M98 18L116 22" stroke="var(--v1)" stroke-width="5" stroke-linecap="round"/><circle cx="117" cy="31" r="5" fill="#fff3b8"/>${wh(34,16)}${wh(124,16)}`,
`<path d="M106 26L126 78M34 78L62 56" stroke="var(--v5)" stroke-width="6"/><path d="M56 48H100L92 78H60Z" fill="#6d6468"/><path d="M62 60H94M61 68H92" stroke="var(--v5)" stroke-width="3"/><path d="M66 32Q84 20 104 32L98 48H64Z" fill="#1d5c4c"/><path d="M70 34Q84 26 98 33" stroke="#7cc4ae" stroke-width="3" fill="none"/><path d="M22 38Q44 32 68 38L66 47H28Z" fill="var(--v1)"/><path d="M94 18H110" stroke="var(--v1)" stroke-width="5" stroke-linecap="round"/><circle cx="114" cy="33" r="8" fill="#fff3b8" stroke="var(--v5)" stroke-width="3"/><path d="M58 82H18" stroke="var(--v5)" stroke-width="6" stroke-linecap="round"/>${wh(32)}${wh(127)}`,
`<path d="M110 34L128 78M34 78L64 58" stroke="var(--v2)" stroke-width="7"/><path d="M58 50H104L90 80H64Z" fill="var(--v2)"/><path d="M60 40L78 22Q98 20 110 34L120 40L98 60L70 50Z" fill="#2767d8"/><path d="M78 22Q98 20 110 34L88 38Z" fill="#7daaf5"/><path d="M14 26L40 32L68 42L64 50L36 42Z" fill="var(--v1)"/><path d="M98 18L110 20" stroke="var(--v1)" stroke-width="5" stroke-linecap="round"/><path d="M110 32L124 38L116 48Z" fill="#fff3b8"/><path d="M66 80L30 66" stroke="var(--v5)" stroke-width="8" stroke-linecap="round"/>${wh(32)}${wh(129)}`,
`<path d="M8 76V56Q10 48 34 46Q50 26 66 26H94Q108 28 122 47Q148 50 152 60V76Z" fill="var(--v3)"/><path d="M8 76V62H152V76Z" fill="var(--v4)"/><path d="M44 46Q54 32 68 32H76V46ZM82 32H92Q102 33 112 46H82Z" fill="var(--v2)"/><path d="M143 54L151 58V62H142Z" fill="#fff3b8"/><path d="M84 53H94" stroke="var(--v2)" stroke-width="3"/>${wh(38,16)}${wh(122,16)}`];
export function vehiclePic(type) {
  const i = Math.max(0, ['scooter', 'bike', 'sport', 'car'].indexOf(type));
  return `<svg class="vpic" viewBox="0 0 160 100" aria-hidden="true">${PIC[i]}</svg>`;
}

// ---------- category icons (Lucide, ISC licence) ----------
const CATS = [
  [/petrol|fuel|diesel/i, '<path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0v-6.998a2 2 0 0 0-.59-1.42L18 5"/><path d="M14 21V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v16"/><path d="M2 21h13"/><path d="M3 9h11"/>'],
  [/food|dining|restaurant|snack/i, '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2zm0 0v7"/>'],
  [/grocer|vegetable|milk/i, '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>'],
  [/home suppl|household|furnit/i, '<path d="M20 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3"/><path d="M2 16a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v1.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5V11a2 2 0 0 0-4 0z"/><path d="M4 18v2"/><path d="M20 18v2"/><path d="M12 4v9"/>'],
  [/shop|cloth|dress/i, '<path d="M16 10a4 4 0 0 1-8 0"/><path d="M3.103 6.034h17.794"/><path d="M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z"/>'],
  [/bill|utilit|electric|recharge|phone|internet/i, '<path d="M15.914 4a1.5 1.5 0 0 0-2.474-1.561l-9 9A1.5 1.5 0 0 0 5.5 14h4.002a.5.5 0 0 1 .471.666L8.086 20a1.5 1.5 0 0 0 2.475 1.56l9-9A1.5 1.5 0 0 0 18.5 10h-3.997a.5.5 0 0 1-.472-.667z"/>'],
  [/travel|transport|cab|bus|train|flight|trip/i, '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2s-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>'],
  [/health|medic|doctor|hospital/i, '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>'],
  [/rent|house|home loan/i, '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'],
  [/educat|school|course|book|fees/i, '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>'],
  [/entertain|movie|fun|subscription|ott/i, '<path d="m12.296 3.464 3.02 3.956"/><path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3z"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m6.18 5.276 3.1 3.899"/>'],
  [/gift|donat/i, '<path d="M12 7v14"/><path d="M20 11v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="M7.5 7a1 1 0 0 1 0-5A4.8 8 0 0 1 12 7a4.8 8 0 0 1 4.5-5 1 1 0 0 1 0 5"/><rect x="3" y="7" width="18" height="4" rx="1"/>'],
  [/emi|loan|insur|tax/i, '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>'],
  [/salary|business|freelanc|work|bonus/i, '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>'],
  [/invest|saving|interest|dividend/i, '<path d="M16 7h6v6"/><path d="m22 7-8.5 8.5-5-5L2 17"/>'],
  [/transfer/i, '<path d="M8 3 4 7l4 4"/><path d="M4 7h16"/><path d="m16 21 4-4-4-4"/><path d="M20 17H4"/>'],
  [/other|everything/i, '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>'],
];
const CAT_ANY = '<path d="M12 17V7"/><path d="M16 8h-6a2 2 0 0 0 0 4h4a2 2 0 0 1 0 4H8"/><path d="M4 3a1 1 0 0 1 1-1 1.3 1.3 0 0 1 .7.2l.933.6a1.3 1.3 0 0 0 1.4 0l.934-.6a1.3 1.3 0 0 1 1.4 0l.933.6a1.3 1.3 0 0 0 1.4 0l.933-.6a1.3 1.3 0 0 1 1.4 0l.934.6a1.3 1.3 0 0 0 1.4 0l.933-.6A1.3 1.3 0 0 1 19 2a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1 1.3 1.3 0 0 1-.7-.2l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.934.6a1.3 1.3 0 0 1-1.4 0l-.933-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-1.4 0l-.934-.6a1.3 1.3 0 0 0-1.4 0l-.933.6a1.3 1.3 0 0 1-.7.2 1 1 0 0 1-1-1z"/>';
export function catPic(name, kind = 'expense') {
  const hit = CATS.find((c) => c[0].test(kind === 'transfer' ? 'transfer' : name || ''));
  return `<span class="cpic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${hit ? hit[1] : CAT_ANY}</svg></span>`;
}
