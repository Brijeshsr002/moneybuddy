// Minimal PDF writer: A4 pages, Helvetica text, filled boxes and lines.
// No external library. Coordinates are in points from the TOP-left corner.
// Standard PDF fonts have no rupee sign, so amounts use "Rs".

export const A4 = { w: 595.28, h: 841.89 };

// Helvetica glyph widths (per 1000 units) for the characters we use most.
const W = { ' ': 278, ',': 278, '.': 278, '-': 333, '%': 889, '/': 278, ':': 278, '(': 333, ')': 333, '+': 584, 'R': 722, 's': 500, '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556, 'i': 222, 'l': 222, 'j': 222, 't': 278, 'f': 278, 'r': 333, 'I': 278, 'm': 833, 'w': 722, 'M': 833, 'W': 944 };

export function toLatin(str) {
  return String(str ?? '')
    .replace(/₹\s?/g, 'Rs ')
    .replace(/[·•]/g, '-')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7E]/g, '?');
}

export function textWidth(str, size, bold = false) {
  let u = 0;
  for (const ch of toLatin(str)) u += W[ch] ?? (ch >= 'A' && ch <= 'Z' ? 667 : 520);
  return (u / 1000) * size * (bold ? 1.05 : 1);
}

const esc = (s) => toLatin(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const n = (v) => (Math.round(v * 100) / 100).toString();
const rgb = (hex) => {
  const c = hex.replace('#', '');
  return [0, 2, 4].map((i) => n(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ');
};

export class Pdf {
  constructor() { this.pages = []; this.addPage(); }
  addPage() { this.ops = []; this.pages.push(this.ops); return this; }
  get pageCount() { return this.pages.length; }

  text(x, y, str, { size = 10, bold = false, color = '#23253a', align = 'left' } = {}) {
    const w = textWidth(str, size, bold);
    const tx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${n(size)} Tf ${rgb(color)} rg ${n(tx)} ${n(A4.h - y)} Td (${esc(str)}) Tj ET`);
    return this;
  }

  // Wraps text to a width; returns the y after the last line.
  para(x, y, str, width, { size = 10, lead = 1.4, ...opts } = {}) {
    const words = toLatin(str).split(/\s+/);
    let line = '';
    for (const wd of words) {
      const t = line ? line + ' ' + wd : wd;
      if (textWidth(t, size) > width && line) { this.text(x, y, line, { size, ...opts }); y += size * lead; line = wd; }
      else line = t;
    }
    if (line) { this.text(x, y, line, { size, ...opts }); y += size * lead; }
    return y;
  }

  rect(x, y, w, h, fill = '#eeeeee') {
    this.ops.push(`${rgb(fill)} rg ${n(x)} ${n(A4.h - y - h)} ${n(w)} ${n(h)} re f`);
    return this;
  }

  line(x1, y1, x2, y2, color = '#e6e8f0', width = 0.8) {
    this.ops.push(`${rgb(color)} RG ${n(width)} w ${n(x1)} ${n(A4.h - y1)} m ${n(x2)} ${n(A4.h - y2)} l S`);
    return this;
  }

  toBytes() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add(null);
    const pagesId = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const ops of this.pages) {
      const stream = ops.join('\n');
      const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n';
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) out += `${String(off).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    // Everything is ASCII, so one char = one byte.
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i);
    return bytes;
  }
}
