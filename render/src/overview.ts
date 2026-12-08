// Overview layout: a view opened on a package or the whole model shows one frame per element,
// nested in package frames. Frames are independent diagrams (no edges between them), so each is
// laid out on its own (ELK, or the sequence layout) and the frames are packed into rows.

import type { VisibleGraph, VisibleNode } from './filter.ts';
import { G, layoutGraph, measure, type ElkLike, type LaidOut, type LayoutOptions, type LNode, type Pt } from './layout.ts';
import { layoutSequence } from './sequence.ts';

const GAP = 28;
const PAD = 20;
const PKG_PAD = 16;
const FRAME_PAD = 14;
/** Rows are filled up to this width/height ratio of the group's area. */
const ASPECT = 1.6;
const lh = (size: number) => Math.round(size * G.lineHeight);

interface Block {
  w: number;
  h: number;
  /** Shift everything by (dx, dy) into the final diagram. */
  emit(dx: number, dy: number, out: LaidOut): void;
}

export const isOverview = (g: VisibleGraph) => !!g.overview;

export async function layoutOverview(g: VisibleGraph, opt: LayoutOptions, elk: ElkLike): Promise<LaidOut> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const kids = new Map<string | undefined, VisibleNode[]>();
  for (const n of g.nodes) (kids.get(n.parent) ?? kids.set(n.parent, []).get(n.parent)!).push(n);
  const isGroup = (n: VisibleNode) => n.kind === 'package';

  /** The frame and everything inside it, in diagram order (the sequence layout relies on it). */
  const subtree = (root: VisibleNode): VisibleNode[] => {
    const ids = new Set([root.id]);
    const stack = [...(kids.get(root.id) ?? [])];
    while (stack.length) {
      const n = stack.pop()!;
      ids.add(n.id);
      stack.push(...(kids.get(n.id) ?? []));
    }
    return g.nodes.filter((n) => ids.has(n.id)).map((n) => (n.id === root.id ? { ...n, parent: undefined } : n));
  };

  const frame = async (f: VisibleNode): Promise<Block> => {
    const nodes = subtree(f);
    const ids = new Set(nodes.map((n) => n.id));
    const sub: VisibleGraph = { ...g, note: undefined, overview: false, nodes, edges: g.edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
    const lo = g.view === 'sequence' ? layoutSequence(sub, opt) : await layoutGraph(sub, opt, elk);
    let own = lo.nodes.find((n) => n.id === f.id);
    // the sequence layout draws lifelines only: put them into a frame box with the title
    let header = 0;
    if (!own) {
      const content = measure(f);
      header = lo.nodes.length ? content.headerHeight + 6 : 0;
      own = { id: f.id, x: 0, y: 0, w: 0, h: 0, node: f, container: lo.nodes.length > 0, content, contentX: 0, contentY: 0 };
      lo.nodes.unshift(own);
    }
    const others = lo.nodes.filter((n) => n !== own);
    const b = bbox(lo, others.length ? others : [own]);
    if (own.w === 0) {
      // synthesized frame box around the sequence content
      const w = Math.max(b.x1 - b.x0 + 2 * FRAME_PAD, own.content.width + 2 * G.pad);
      const h = others.length ? b.y1 - b.y0 + header + FRAME_PAD : Math.round(own.content.height * 1.2);
      const shiftX = (w - (b.x1 - b.x0)) / 2 - b.x0;
      const shiftY = header - b.y0;
      translate(lo, others, shiftX, shiftY);
      Object.assign(own, { x: 0, y: 0, w, h, contentX: (w - own.content.width) / 2, contentY: 0 });
      lo.note = undefined;
      return block(lo, { x0: 0, y0: 0, x1: w, y1: h });
    }
    return block(lo, bbox(lo, lo.nodes));
  };

  const group = async (members: VisibleNode[]): Promise<{ w: number; h: number; place: { b: Block; x: number; y: number }[] }> => {
    const blocks: Block[] = [];
    for (const m of members) blocks.push(isGroup(m) ? await pkg(m) : await frame(m));
    // rows up to a target width (area-based), at least as wide as the widest block
    const area = blocks.reduce((s, b) => s + (b.w + GAP) * (b.h + GAP), 0);
    const target = Math.max(...blocks.map((b) => b.w), Math.sqrt(area * ASPECT));
    const place: { b: Block; x: number; y: number }[] = [];
    let x = 0, y = 0, rowH = 0, w = 0;
    for (const b of blocks) {
      if (x > 0 && x + b.w > target) {
        x = 0;
        y += rowH + GAP;
        rowH = 0;
      }
      place.push({ b, x, y });
      x += b.w + GAP;
      rowH = Math.max(rowH, b.h);
      w = Math.max(w, x - GAP);
    }
    return { w, h: blocks.length ? y + rowH : 0, place };
  };

  const pkg = async (p: VisibleNode): Promise<Block> => {
    const content = measure(p);
    const inner = await group(kids.get(p.id) ?? []);
    const top = G.tabHeight + 10;
    const w = Math.max(inner.w + 2 * PKG_PAD, content.width + 40);
    const h = inner.place.length ? top + inner.h + PKG_PAD : content.height + 20;
    return {
      w, h,
      emit(dx, dy, out) {
        out.nodes.push({ id: p.id, x: dx, y: dy, w, h, node: p, container: inner.place.length > 0, content, contentX: 0, contentY: 0 });
        for (const q of inner.place) q.b.emit(dx + PKG_PAD + q.x, dy + top + q.y, out);
      },
    };
  };

  const top = await group(kids.get(undefined) ?? []);
  const out: LaidOut = { width: 0, height: 0, nodes: [], ports: [], edges: [], options: opt, ms: 0 };
  let y0 = PAD;
  if (g.note) {
    const lines = wrapNote(g.note, Math.max(400, top.w));
    out.note = { x: PAD, y: PAD, lines };
    y0 += lines.length * lh(11) + 12;
  }
  for (const q of top.place) q.b.emit(PAD + q.x, y0 + q.y, out);
  out.width = Math.max(320, top.w + 2 * PAD);
  out.height = y0 + top.h + PAD;
  if (out.lanes && !out.lanes.length) out.lanes = undefined;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  out.ms = Math.round(t1 - t0);
  return out;
}

interface Box { x0: number; y0: number; x1: number; y1: number }

/** Extent of the given nodes plus all ports, edges and labels of the layout. */
function bbox(lo: LaidOut, nodes: LNode[]): Box {
  const b: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const add = (x: number, y: number, w = 0, h = 0) => {
    b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x + w); b.y1 = Math.max(b.y1, y + h);
  };
  for (const n of nodes) add(n.x, n.y, n.w, n.h);
  for (const p of lo.ports) {
    add(p.x, p.y, p.w, p.h);
    if (p.label) add(p.label.x, p.label.y, p.label.w, p.label.h);
  }
  for (const e of lo.edges) {
    for (const p of e.points) add(p.x, p.y);
    for (const l of e.labels) add(l.x, l.y, l.w, l.h);
  }
  for (const l of lo.lanes ?? []) add(l.x, l.y, l.w, l.h);
  if (!isFinite(b.x0)) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return b;
}

function translate(lo: LaidOut, nodes: LNode[], dx: number, dy: number) {
  const mv = (p: Pt) => { p.x += dx; p.y += dy; };
  for (const n of nodes) mv(n);
  for (const p of lo.ports) { mv(p); if (p.label) mv(p.label); }
  for (const e of lo.edges) { e.points.forEach(mv); e.junctions.forEach(mv); e.labels.forEach(mv); }
  for (const l of lo.lanes ?? []) mv(l);
}

/** A laid-out frame whose content box is {@code b}; emitted with b's corner at (dx, dy). */
function block(lo: LaidOut, b: Box): Block {
  return {
    w: b.x1 - b.x0,
    h: b.y1 - b.y0,
    emit(dx, dy, out) {
      translate(lo, lo.nodes, dx - b.x0, dy - b.y0);
      out.nodes.push(...lo.nodes);
      out.ports.push(...lo.ports);
      out.edges.push(...lo.edges);
      if (lo.lanes?.length) (out.lanes ??= []).push(...lo.lanes);
    },
  };
}

function wrapNote(text: string, width: number): string[] {
  // approximate: 6 px per character at 11 px
  const max = Math.max(40, Math.floor(width / 6));
  const lines: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/)) {
    if (cur && (cur + ' ' + w).length > max) { lines.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines;
}
