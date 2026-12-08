// Sequence diagram layout (no ELK): lifelines as columns, activations in time order, messages
// as horizontal arrows. Produces the same LaidOut structure as the ELK layout, so rendering,
// hover, selection and export work unchanged.

import type { VisibleEdge, VisibleGraph, VisibleNode } from './filter.ts';
import { G, measure, type LaidOut, type LEdge, type LNode, type LayoutOptions, type Pt } from './layout.ts';
import { edgeStyle } from './styles.ts';
import { textWidth } from './text.ts';

const PAD = 20;
const COL_GAP = 56;
const ROW_GAP = 14;
const MSG_STEP = 18;
const lh = (size: number) => Math.round(size * G.lineHeight);

function wrap(text: string, width: number, size: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/)) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(next, size) > width) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

function labelOf(e: VisibleEdge, withLabels: boolean): string | undefined {
  const parts: string[] = [];
  const st = edgeStyle(e.kind);
  if (st.keyword) parts.push(`«${st.keyword}»`);
  if (withLabels && e.label) parts.push(e.label);
  if (e.count > 1) parts.push(`×${e.count}`);
  return parts.length ? parts.join(' ') : undefined;
}

export function layoutSequence(g: VisibleGraph, opt: LayoutOptions): LaidOut {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const lifelines = g.nodes.filter((n) => n.kind === 'lifeline');
  const col = new Map(lifelines.map((l, i) => [l.id, i]));
  const activations = g.nodes.filter((n) => n.kind === 'activation' && n.treeParent && col.has(n.treeParent));
  const messages = g.edges.filter((e) => e.kind !== 'lifeline');
  const columnOf = (id: string) => {
    if (col.has(id)) return col.get(id)!;
    const n = g.nodes.find((x) => x.id === id);
    return n?.treeParent !== undefined ? col.get(n.treeParent) : undefined;
  };

  // column widths: lifeline head or widest activation
  const contents = new Map(g.nodes.map((n) => [n.id, measure(n)]));
  const colW = lifelines.map((l) => {
    let w = contents.get(l.id)!.width;
    for (const a of activations) if (a.treeParent === l.id) w = Math.max(w, contents.get(a.id)!.width);
    return w;
  });
  // gaps: wide enough for the labels of messages between neighbouring columns
  const labels = new Map(messages.map((e) => [e.id, labelOf(e, opt.labels)]));
  const gaps = lifelines.map(() => COL_GAP);
  for (const e of messages) {
    const a = columnOf(e.source), b = columnOf(e.target);
    const text = labels.get(e.id);
    if (a === undefined || b === undefined || a === b || !text) continue;
    const span = Math.abs(b - a);
    const need = (textWidth(text, G.edgeLabelSize) + 24) / span;
    for (let i = Math.min(a, b); i < Math.max(a, b); i++) gaps[i] = Math.max(gaps[i], need);
  }
  const cx: number[] = [];
  let x = PAD;
  for (let i = 0; i < lifelines.length; i++) {
    cx.push(x + colW[i] / 2);
    x += colW[i] + gaps[i];
  }
  const width = Math.max(x - gaps[gaps.length - 1] + PAD, 320);

  // note on top
  let y = PAD;
  const note = g.note ? { x: PAD, y, lines: wrap(g.note, Math.max(300, width - 2 * PAD), 11) } : undefined;
  if (note) y += note.lines.length * lh(11) + 12;

  const nodesOut: LNode[] = [];
  const edgesOut: LEdge[] = [];
  const headH = Math.max(0, ...lifelines.map((l) => contents.get(l.id)!.height));
  lifelines.forEach((l, i) => {
    const c = contents.get(l.id)!;
    nodesOut.push({ id: l.id, x: cx[i] - colW[i] / 2, y, w: colW[i], h: headH, node: l, container: false, content: c, contentX: (colW[i] - c.width) / 2, contentY: (headH - c.height) / 2 });
  });
  y += headH + 24;

  // activations in time order; incoming messages are drawn at the activation's top
  const incoming = new Map<string, VisibleEdge[]>();
  for (const e of messages) if (g.nodes.some((n) => n.id === e.target && n.kind === 'activation')) (incoming.get(e.target) ?? incoming.set(e.target, []).get(e.target)!).push(e);
  const msgY = new Map<string, number>();
  const actBox = new Map<string, LNode>();
  for (const a of activations) {
    const c = contents.get(a.id)!;
    const ins = incoming.get(a.id) ?? [];
    y += ins.length ? lh(G.edgeLabelSize) + 2 : 0;
    const h = Math.max(c.height, 12 + ins.length * MSG_STEP);
    const i = col.get(a.treeParent!)!;
    const w = c.width;
    const box: LNode = { id: a.id, x: cx[i] - w / 2, y, w, h, node: a, container: false, content: c, contentX: 0, contentY: (h - c.height) / 2 };
    nodesOut.push(box);
    actBox.set(a.id, box);
    ins.forEach((e, k) => msgY.set(e.id, y + 10 + k * MSG_STEP));
    y += h + ROW_GAP;
  }
  // messages between lifelines (explicit sequences, or both ends collapsed): one row each
  for (const e of messages) {
    if (msgY.has(e.id)) continue;
    const src = actBox.get(e.source);
    if (src) msgY.set(e.id, src.y + src.h - 6);
    else {
      y += lh(G.edgeLabelSize) + 6;
      msgY.set(e.id, y);
      y += MSG_STEP;
    }
  }
  const bottom = y + 16;

  // lifeline stems
  lifelines.forEach((l, i) => {
    const edge: VisibleEdge = { id: `lifeline:${l.id}`, kind: 'lifeline', source: l.id, target: l.id, lifted: false, count: 1, elementId: l.elementId };
    const pts: Pt[] = [{ x: cx[i], y: nodesOut[i].y + headH }, { x: cx[i], y: bottom }];
    edgesOut.push({ id: edge.id, points: pts, spline: false, reversed: false, labels: [], junctions: [], edge });
  });

  for (const e of messages) {
    const a = columnOf(e.source), b = columnOf(e.target);
    const my = msgY.get(e.id);
    if (a === undefined || b === undefined || a === b || my === undefined) continue;
    const right = b > a;
    const sBox = actBox.get(e.source);
    const tBox = actBox.get(e.target);
    // leave from the activation while it runs, otherwise from the lifeline
    const sx = sBox && my >= sBox.y && my <= sBox.y + sBox.h ? (right ? sBox.x + sBox.w : sBox.x) : cx[a];
    const tx = tBox ? (right ? tBox.x : tBox.x + tBox.w) : cx[b];
    const text = labels.get(e.id);
    const lw = text ? Math.ceil(textWidth(text, G.edgeLabelSize)) + 6 : 0;
    const lhh = lh(G.edgeLabelSize) + 2;
    edgesOut.push({
      id: e.id, points: [{ x: sx, y: my }, { x: tx, y: my }], spline: false, reversed: false, junctions: [],
      labels: text ? [{ x: (sx + tx) / 2 - lw / 2, y: my - lhh - 1, w: lw, h: lhh, text }] : [],
      edge: e,
    });
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    width, height: bottom + PAD, nodes: nodesOut, ports: [], edges: edgesOut, note,
    options: { ...opt, routing: 'polyline' }, ms: Math.round(t1 - t0),
  };
}

export const isSequence = (g: { view: string }) => g.view === 'sequence';
