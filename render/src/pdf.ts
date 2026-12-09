// Vector PDF from the rendered SVG tree (the same VNode tree the SVG export serializes), so PDF
// and SVG look identical. No dependencies: one page exactly as large as the diagram, the
// standard Helvetica fonts (whose metrics the layout already uses), WinAnsi text encoding.
// Supports what svg.ts produces: g/svg (translate, rotate, opacity), rect (rounded), circle,
// ellipse, line, path (M L H V Q C A Z, absolute and relative), text, markers, title.

import type { VNode } from './svg.ts';
import { textWidth } from './text.ts';

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];
const translate = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const rotate = (deg: number): M => {
  const r = (deg * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
};
const n = (v: number) => {
  const s = (Math.round(v * 1000) / 1000).toString();
  return s === '-0' ? '0' : s;
};

// ---------------------------------------------------------------- colors

interface Rgba { r: number; g: number; b: number; a: number }
function color(v: string | number | undefined): Rgba | null {
  if (v === undefined || v === 'none' || v === 'transparent') return null;
  const s = String(v).trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) {
    const [r, g, b] = m[1].split('').map((c) => parseInt(c + c, 16) / 255);
    return { r, g, b, a: 1 };
  }
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) return { r: parseInt(m[1].slice(0, 2), 16) / 255, g: parseInt(m[1].slice(2, 4), 16) / 255, b: parseInt(m[1].slice(4, 6), 16) / 255, a: 1 };
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: p.length > 3 ? p[3] : 1 };
  }
  if (s === 'white') return { r: 1, g: 1, b: 1, a: 1 };
  return { r: 0, g: 0, b: 0, a: 1 };
}

// ---------------------------------------------------------------- paths

/** Absolute path segments: M x y | L x y | C x1 y1 x2 y2 x y | Z. */
type Seg = { op: 'M' | 'L'; p: number[] } | { op: 'C'; p: number[] } | { op: 'Z'; p: number[] };

export function parsePath(d: string): Seg[] {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const out: Seg[] = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0;
  const num = () => parseFloat(toks[i++]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    switch (cmd.toUpperCase()) {
      case 'M': {
        x = ox + num(); y = oy + num(); sx = x; sy = y;
        out.push({ op: 'M', p: [x, y] });
        cmd = rel ? 'l' : 'L'; // further pairs are line-tos
        break;
      }
      case 'L': x = ox + num(); y = oy + num(); out.push({ op: 'L', p: [x, y] }); break;
      case 'H': x = ox + num(); out.push({ op: 'L', p: [x, y] }); break;
      case 'V': y = oy + num(); out.push({ op: 'L', p: [x, y] }); break;
      case 'C': {
        const p = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()];
        out.push({ op: 'C', p }); x = p[4]; y = p[5];
        break;
      }
      case 'Q': {
        const qx = ox + num(), qy = oy + num(), ex = ox + num(), ey = oy + num();
        out.push({ op: 'C', p: [x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey] });
        x = ex; y = ey;
        break;
      }
      case 'A': {
        const rx = num(), ry = num(), rot = num(), large = num(), sweep = num(), ex = ox + num(), ey = oy + num();
        for (const c of arcToCubics(x, y, rx, ry, rot, large !== 0, sweep !== 0, ex, ey)) out.push({ op: 'C', p: c });
        x = ex; y = ey;
        break;
      }
      case 'Z': out.push({ op: 'Z', p: [] }); x = sx; y = sy; break;
      default: i++; // unknown command: skip a token so parsing always ends
    }
  }
  return out;
}

/** SVG elliptical arc → cubic beziers (endpoint parameterization, segments of at most 90°). */
function arcToCubics(x1: number, y1: number, rx: number, ry: number, rotDeg: number, large: boolean, sweep: boolean, x2: number, y2: number): number[][] {
  if (rx === 0 || ry === 0) return [[x1, y1, x2, y2, x2, y2]];
  const phi = (rotDeg * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const co = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const step = dt / segs, k = (4 / 3) * Math.tan(step / 4);
  const pt = (t: number) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const der = (t: number) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const out: number[][] = [];
  for (let s = 0; s < segs; s++) {
    const a = t1 + s * step, b = a + step;
    const [ax, ay] = pt(a), [bx, by] = pt(b), [dax, day] = der(a), [dbx, dby] = der(b);
    out.push([ax + k * dax, ay + k * day, bx - k * dbx, by - k * dby, bx, by]);
  }
  return out;
}

function segsToOps(segs: Seg[]): string {
  return segs.map((s) => (s.op === 'Z' ? 'h' : `${s.p.map(n).join(' ')} ${s.op === 'M' ? 'm' : s.op === 'L' ? 'l' : 'c'}`)).join('\n');
}

/** Start/end point of a path and the direction (radians) in which it leaves/arrives. */
function ends(segs: Seg[]): { start?: [number, number, number]; end?: [number, number, number] } {
  const pts: [number, number][] = [];
  for (const s of segs) {
    if (s.op === 'Z') continue;
    for (let i = 0; i < s.p.length; i += 2) pts.push([s.p[i], s.p[i + 1]]);
  }
  if (pts.length < 2) return {};
  const first = pts[0];
  const next = pts.find((p) => p[0] !== first[0] || p[1] !== first[1]) ?? pts[1];
  const last = pts[pts.length - 1];
  const prev = [...pts].reverse().find((p) => p[0] !== last[0] || p[1] !== last[1]) ?? pts[pts.length - 2];
  return {
    start: [first[0], first[1], Math.atan2(next[1] - first[1], next[0] - first[0])],
    end: [last[0], last[1], Math.atan2(last[1] - prev[1], last[0] - prev[0])],
  };
}

function rectSegs(x: number, y: number, w: number, h: number, rx: number): Seg[] {
  if (!rx) return [{ op: 'M', p: [x, y] }, { op: 'L', p: [x + w, y] }, { op: 'L', p: [x + w, y + h] }, { op: 'L', p: [x, y + h] }, { op: 'Z', p: [] }];
  const r = Math.min(rx, w / 2, h / 2);
  return parsePath(`M${x + r},${y} H${x + w - r} A${r},${r} 0 0 1 ${x + w},${y + r} V${y + h - r} A${r},${r} 0 0 1 ${x + w - r},${y + h} H${x + r} A${r},${r} 0 0 1 ${x},${y + h - r} V${y + r} A${r},${r} 0 0 1 ${x + r},${y} Z`);
}

function ellipseSegs(cx: number, cy: number, rx: number, ry: number): Seg[] {
  return parsePath(`M${cx - rx},${cy} A${rx},${ry} 0 1 0 ${cx + rx},${cy} A${rx},${ry} 0 1 0 ${cx - rx},${cy} Z`);
}

// ---------------------------------------------------------------- text

const WIN_ANSI: Record<string, number> = {
  '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99,
};
const REPLACE: Record<string, string> = { '≥': '>=', '≤': '<=', '≠': '!=', '→': '->', '←': '<-', '⊕': '(+)' };

/** PDF string literal in WinAnsi encoding (characters outside it become '?'). */
function pdfString(s: string): string {
  let out = '';
  for (const ch of s) {
    const rep = REPLACE[ch];
    if (rep) { out += pdfString(rep).slice(1, -1); continue; }
    const c = ch.codePointAt(0)!;
    let b: number;
    if (c >= 32 && c < 127) b = c;
    else if (WIN_ANSI[ch] !== undefined) b = WIN_ANSI[ch];
    else if (c >= 0xa0 && c <= 0xff) b = c;
    else b = 63;
    const chr = String.fromCharCode(b);
    out += chr === '(' || chr === ')' || chr === '\\' ? '\\' + chr : b < 32 || b > 126 ? '\\' + b.toString(8).padStart(3, '0') : chr;
  }
  return `(${out})`;
}

const FONTS = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'];

// ---------------------------------------------------------------- document

interface Style { opacity: number; font: number; size: number }

export interface PdfOptions {
  title?: string;
}

/** A one-page vector PDF of an SVG tree from renderSvg (with standalone: true and literal colors). */
export function toPdf(root: VNode, opt: PdfOptions = {}): Uint8Array {
  const vb = String(root.attrs.viewBox ?? `0 0 ${root.attrs.width} ${root.attrs.height}`).split(/\s+/).map(Number);
  const W = vb[2], H = vb[3];
  // PDF pages are limited to 14400 units: very large diagrams are scaled down to fit
  const scale = Math.min(1, 14400 / Math.max(W, H));
  const markers = new Map<string, VNode>();
  const collect = (v: VNode) => {
    if (v.tag === 'marker' && v.attrs.id) markers.set(String(v.attrs.id), v);
    for (const c of v.children ?? []) if (typeof c !== 'string') collect(c);
  };
  collect(root);

  const gstates = new Map<string, string>();
  /** Graphics state with fill alpha (ca) and stroke alpha (CA). */
  const gs = (fill: number, stroke = fill) => {
    const key = `${n(fill)} ${n(stroke)}`;
    if (!gstates.has(key)) gstates.set(key, `GS${gstates.size}`);
    return gstates.get(key)!;
  };
  const ops: string[] = [];
  let title = opt.title;

  const paint = (segs: Seg[], a: VNode['attrs'], st: Style, ctm: M) => {
    const fill = color(a.fill ?? '#000');
    const stroke = color(a.stroke);
    const sw = a['stroke-width'] !== undefined ? Number(a['stroke-width']) : 1;
    if (!fill && !(stroke && sw > 0)) return;
    const op = Number(a.opacity ?? 1) * st.opacity;
    ops.push('q');
    ops.push(`${ctm.map(n).join(' ')} cm`);
    ops.push(`/${gs((fill?.a ?? 1) * op, (stroke?.a ?? 1) * op)} gs`);
    if (fill) ops.push(`${n(fill.r)} ${n(fill.g)} ${n(fill.b)} rg`);
    if (stroke) {
      ops.push(`${n(stroke.r)} ${n(stroke.g)} ${n(stroke.b)} RG ${n(sw)} w`);
      ops.push(a['stroke-linejoin'] === 'round' ? '1 j' : '0 j');
      ops.push(a['stroke-linecap'] === 'round' ? '1 J' : '0 J');
      const dash = a['stroke-dasharray'];
      ops.push(dash && dash !== 'none' ? `[${String(dash).split(/[\s,]+/).map(Number).map(n).join(' ')}] 0 d` : '[] 0 d');
    }
    ops.push(segsToOps(segs));
    ops.push(fill && stroke && sw > 0 ? 'B' : fill ? 'f' : 'S');
    ops.push('Q');
  };

  const marker = (ref: string | number | undefined, at: [number, number, number] | undefined, reverse: boolean, st: Style, ctm: M) => {
    const id = ref ? /url\(#([^)]+)\)/.exec(String(ref))?.[1] : undefined;
    const m = id ? markers.get(id) : undefined;
    if (!m || !at) return;
    const orient = String(m.attrs.orient ?? 'auto');
    const angle = (at[2] * 180) / Math.PI + (reverse && orient === 'auto-start-reverse' ? 180 : 0);
    const t = mul(mul(mul(ctm, translate(at[0], at[1])), rotate(angle)), translate(-Number(m.attrs.refX ?? 0), -Number(m.attrs.refY ?? 0)));
    for (const c of m.children ?? []) if (typeof c !== 'string') draw(c, st, t);
  };

  const draw = (v: VNode, parent: Style, ctm: M) => {
    const a = v.attrs;
    if (v.tag === 'defs' || v.tag === 'marker') return;
    if (v.tag === 'title') {
      title ??= (v.children ?? []).join('');
      return;
    }
    let m = ctm;
    if (a.transform) {
      for (const [, fn, args] of String(a.transform).matchAll(/(\w+)\(([^)]*)\)/g)) {
        const p = args.split(/[\s,]+/).filter(Boolean).map(Number);
        if (fn === 'translate') m = mul(m, translate(p[0], p[1] ?? 0));
        else if (fn === 'rotate') m = mul(m, p.length === 3 ? mul(mul(translate(p[1], p[2]), rotate(p[0])), translate(-p[1], -p[2])) : rotate(p[0]));
        else if (fn === 'scale') m = mul(m, [p[0], 0, 0, p[1] ?? p[0], 0, 0]);
      }
    }
    const st: Style = { ...parent };
    if (v.tag === 'g' || v.tag === 'svg') {
      if (a.opacity !== undefined) st.opacity *= Number(a.opacity);
      for (const c of v.children ?? []) if (typeof c !== 'string') draw(c, st, m);
      return;
    }
    const num = (k: string) => Number(a[k] ?? 0);
    switch (v.tag) {
      case 'rect':
        paint(rectSegs(num('x'), num('y'), num('width'), num('height'), num('rx')), a, st, m);
        break;
      case 'circle':
        paint(ellipseSegs(num('cx'), num('cy'), num('r'), num('r')), a, st, m);
        break;
      case 'ellipse':
        paint(ellipseSegs(num('cx'), num('cy'), num('rx'), num('ry')), a, st, m);
        break;
      case 'line':
        paint([{ op: 'M', p: [num('x1'), num('y1')] }, { op: 'L', p: [num('x2'), num('y2')] }], { ...a, fill: 'none' }, st, m);
        break;
      case 'path': {
        const segs = parsePath(String(a.d ?? ''));
        paint(segs, a, st, m);
        if (a['marker-start'] || a['marker-end']) {
          const e = ends(segs);
          const mst = { ...st, opacity: st.opacity * Number(a.opacity ?? 1) };
          marker(a['marker-start'], e.start, true, mst, m);
          marker(a['marker-end'], e.end, false, mst, m);
        }
        break;
      }
      case 'text': {
        const text = (v.children ?? []).filter((c): c is string => typeof c === 'string').join('');
        if (!text) break;
        const size = Number(a['font-size'] ?? 12);
        const bold = Number(a['font-weight']) >= 600 || a['font-weight'] === 'bold';
        const italic = a['font-style'] === 'italic';
        const font = (bold ? 1 : 0) + (italic ? 2 : 0);
        const w = textWidth(text, size, bold);
        const anchor = a['text-anchor'];
        const x = num('x') - (anchor === 'middle' ? w / 2 : anchor === 'end' ? w : 0);
        const fill = color(a.fill ?? '#000');
        if (!fill) break;
        const op = Number(a.opacity ?? 1) * st.opacity;
        ops.push('q', `${m.map(n).join(' ')} cm`, `/${gs(fill.a * op)} gs`, `${n(fill.r)} ${n(fill.g)} ${n(fill.b)} rg`);
        // the page is flipped (y down): flip the glyphs back
        ops.push(`BT /F${font} 1 Tf ${n(size)} 0 0 ${n(-size)} ${n(x)} ${n(num('y'))} Tm ${pdfString(text)} Tj ET`, 'Q');
        break;
      }
      default:
        for (const c of v.children ?? []) if (typeof c !== 'string') draw(c, st, m);
    }
  };

  const pw = W * scale, ph = H * scale;
  draw(root, { opacity: 1, font: 0, size: 12 }, [scale, 0, 0, -scale, 0, ph]);
  const content = ops.join('\n');

  // ---- file structure
  const objs: string[] = [];
  const add = (s: string) => objs.push(s) && objs.length;
  const catalog = add('');
  const pages = add('');
  const fontIds = FONTS.map((f) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`));
  const gsIds = [...gstates].map(([key]) => {
    const [ca, sa] = key.split(' ');
    return add(`<< /Type /ExtGState /ca ${ca} /CA ${sa} >>`);
  });
  const contentId = add(`<< /Length ${latin1Length(content)} >>\nstream\n${content}\nendstream`);
  const res = `<< /Font << ${fontIds.map((id, i) => `/F${i} ${id} 0 R`).join(' ')} >> /ExtGState << ${[...gstates.values()].map((name, i) => `/${name} ${gsIds[i]} 0 R`).join(' ')} >> >>`;
  const page = add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${n(pw)} ${n(ph)}] /Resources ${res} /Contents ${contentId} 0 R >>`);
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`;
  const info = add(`<< /Producer (sysmlv2-visualizer)${title ? ` /Title ${pdfString(title)}` : ''} >>`);

  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(latin1Length(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = latin1Length(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

/** All strings built here are single-byte (latin1), so length = byte count. */
const latin1Length = (s: string) => s.length;
