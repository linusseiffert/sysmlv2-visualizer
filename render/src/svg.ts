// SVG rendering of a laid-out diagram as a tiny virtual DOM. The browser maps it to React
// elements (keyed, so position changes animate); exports serialize it to a string.

import type { LaidOut, LEdge, LLane, LNode, LPort, Pt } from './layout.ts';
import { G, shapeOf } from './layout.ts';
import { edgeStyle, EDGE_STYLES, type Marker, type Theme } from './styles.ts';
import { FONT_FAMILY, textWidth } from './text.ts';

export interface VNode {
  tag: string;
  attrs: Record<string, string | number | undefined>;
  children?: (VNode | string)[];
}

export interface RenderOptions {
  theme: Theme;
  /** Per-kind color overrides (project settings). */
  edgeColors?: Record<string, string>;
  /** Use CSS variables (--edge-<kind>, --ink, ...) instead of literal colors (live UI theming). */
  cssVars?: boolean;
  /** Element ids to highlight (selection / text cursor). */
  highlight?: ReadonlySet<string>;
  /** Include width/height/xmlns for standalone files. */
  standalone?: boolean;
  title?: string;
}

const h = (tag: string, attrs: VNode['attrs'], children?: (VNode | string)[]): VNode => ({ tag, attrs, children });
const lh = (size: number) => Math.round(size * G.lineHeight);
const r1 = (v: number) => Math.round(v * 10) / 10;

interface Palette {
  surface: string; ink: string; ink2: string; border: string; containerFill: string; packageFill: string; labelBg: string; highlight: string;
  edge: (kind: string) => string;
}

function palette(o: RenderOptions): Palette {
  const t = o.theme;
  if (o.cssVars)
    return {
      surface: 'var(--d-surface)', ink: 'var(--d-ink)', ink2: 'var(--d-ink2)', border: 'var(--d-border)',
      containerFill: 'var(--d-container)', packageFill: 'var(--d-package)', labelBg: 'var(--d-label-bg)', highlight: 'var(--d-highlight)',
      edge: (k) => `var(--edge-${k}, var(--d-ink2))`,
    };
  return {
    surface: t.surface, ink: t.ink, ink2: t.ink2, border: t.border, containerFill: t.containerFill, packageFill: t.packageFill,
    labelBg: t.labelBg, highlight: t.highlight,
    edge: (k) => o.edgeColors?.[k] ?? t.slots[edgeStyle(k).color],
  };
}

/** CSS custom properties for the live UI (one block per theme). */
export function themeCss(t: Theme, edgeColors?: Record<string, string>): string {
  const lines = [
    `--d-surface:${t.surface}`, `--d-ink:${t.ink}`, `--d-ink2:${t.ink2}`, `--d-border:${t.border}`,
    `--d-container:${t.containerFill}`, `--d-package:${t.packageFill}`, `--d-label-bg:${t.labelBg}`, `--d-highlight:${t.highlight}`,
  ];
  for (const s of EDGE_STYLES) lines.push(`--edge-${s.kind}:${edgeColors?.[s.kind] ?? t.slots[s.color]}`);
  return lines.join(';');
}

// ------------------------------------------------------------------ markers

const MARKER_PATH: Record<Exclude<Marker, 'none'>, { d: string; filled: 'stroke' | 'surface' | 'none'; w: number; h: number; refX: number }> = {
  triangleHollow: { d: 'M0,0 L12,6 L0,12 Z', filled: 'surface', w: 12, h: 12, refX: 12 },
  triangleHollowDot: { d: 'M0,0 L12,6 L0,12 Z M3.2,4.6 h2.2 v2.8 h-2.2 Z', filled: 'surface', w: 12, h: 12, refX: 12 },
  diamondFilled: { d: 'M0,6 L7,1 L14,6 L7,11 Z', filled: 'stroke', w: 14, h: 12, refX: 14 },
  diamondHollow: { d: 'M0,6 L7,1 L14,6 L7,11 Z', filled: 'surface', w: 14, h: 12, refX: 14 },
  // containment (nested requirement): circle with a cross, at the owner
  circlePlus: { d: 'M0.5,6 A5.5,5.5 0 1 0 11.5,6 A5.5,5.5 0 1 0 0.5,6 Z M6,0.5 V11.5 M0.5,6 H11.5', filled: 'surface', w: 12, h: 12, refX: 11.5 },
  arrowFilled: { d: 'M0,1 L10,6 L0,11 Z', filled: 'stroke', w: 10, h: 12, refX: 10 },
  arrowOpen: { d: 'M0,1 L10,6 L0,11', filled: 'none', w: 10, h: 12, refX: 10 },
};

function markerDefs(kinds: Set<string>, p: Palette, idPrefix: string): VNode[] {
  const out: VNode[] = [];
  for (const kind of kinds) {
    const st = edgeStyle(kind);
    const color = p.edge(kind);
    for (const [end, m] of [['s', st.sourceMarker], ['t', st.targetMarker]] as const) {
      if (m === 'none') continue;
      const mp = MARKER_PATH[m];
      out.push(
        h('marker', {
          id: `${idPrefix}m-${kind}-${end}`, viewBox: `-1 -1 ${mp.w + 2} ${mp.h + 2}`, markerWidth: mp.w + 2, markerHeight: mp.h + 2,
          // refX is the tip that touches the node; start markers are flipped (auto-start-reverse),
          // so with the tip as reference every marker extends outward, never into the box
          refX: mp.refX, refY: 6,
          orient: end === 's' ? 'auto-start-reverse' : 'auto', markerUnits: 'userSpaceOnUse',
        }, [
          h('path', {
            d: mp.d, stroke: color, 'stroke-width': 1.3, 'stroke-linejoin': 'round',
            fill: mp.filled === 'stroke' ? color : mp.filled === 'surface' ? p.surface : 'none',
          }),
        ]),
      );
    }
  }
  return out;
}

// ------------------------------------------------------------------ edges

function pathD(e: LEdge, routing: string): string {
  const pts = e.points;
  if (pts.length < 2) return '';
  if (e.spline) {
    let d = `M${r1(pts[0].x)},${r1(pts[0].y)}`;
    for (let i = 1; i + 2 < pts.length; i += 3)
      d += ` C${r1(pts[i].x)},${r1(pts[i].y)} ${r1(pts[i + 1].x)},${r1(pts[i + 1].y)} ${r1(pts[i + 2].x)},${r1(pts[i + 2].y)}`;
    return d;
  }
  if (routing !== 'orthogonal' || pts.length < 3) return 'M' + pts.map((p) => `${r1(p.x)},${r1(p.y)}`).join(' L');
  // orthogonal: rounded corners keep crossings and corners distinguishable
  const R = 5;
  let d = `M${r1(pts[0].x)},${r1(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const d1 = Math.hypot(b.x - a.x, b.y - a.y), d2 = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(R, d1 / 2, d2 / 2);
    const p1: Pt = { x: b.x - ((b.x - a.x) / (d1 || 1)) * r, y: b.y - ((b.y - a.y) / (d1 || 1)) * r };
    const p2: Pt = { x: b.x + ((c.x - b.x) / (d2 || 1)) * r, y: b.y + ((c.y - b.y) / (d2 || 1)) * r };
    d += ` L${r1(p1.x)},${r1(p1.y)} Q${r1(b.x)},${r1(b.y)} ${r1(p2.x)},${r1(p2.y)}`;
  }
  const z = pts[pts.length - 1];
  return d + ` L${r1(z.x)},${r1(z.y)}`;
}

function renderEdge(e: LEdge, p: Palette, o: RenderOptions, idPrefix: string, routing: string): VNode {
  const st = edgeStyle(e.edge.kind);
  const color = p.edge(e.edge.kind);
  const d = pathD(e, routing);
  // markers are defined for the semantic source/target; a reversed (upward) layout edge swaps them
  const startMarker = e.reversed ? st.targetMarker : st.sourceMarker;
  const endMarker = e.reversed ? st.sourceMarker : st.targetMarker;
  const startId = e.reversed ? 't' : 's';
  const endId = e.reversed ? 's' : 't';
  const hl = o.highlight?.has(e.edge.elementId ?? '');
  const children: VNode[] = [
    h('path', { class: 'edge-hit', d, stroke: 'transparent', 'stroke-width': 12, fill: 'none' }),
    h('path', {
      class: 'edge-line', d, fill: 'none', stroke: color, 'stroke-width': (st.width ?? 1.5) + (hl ? 1.5 : 0),
      'stroke-dasharray': st.dash, 'stroke-linejoin': 'round',
      'marker-start': startMarker !== 'none' ? `url(#${idPrefix}m-${e.edge.kind}-${startId})` : undefined,
      'marker-end': endMarker !== 'none' ? `url(#${idPrefix}m-${e.edge.kind}-${endId})` : undefined,
      opacity: e.edge.inherited ? 0.75 : undefined,
    }),
  ];
  for (const j of e.junctions) children.push(h('circle', { cx: r1(j.x), cy: r1(j.y), r: 3, fill: color }));
  for (const l of e.labels) {
    children.push(
      h('rect', { class: 'edge-label-bg', x: r1(l.x), y: r1(l.y), width: r1(l.w), height: r1(l.h), rx: 2, fill: p.labelBg }),
      h('text', {
        x: r1(l.x + l.w / 2), y: r1(l.y + l.h / 2 + G.edgeLabelSize * 0.35), 'text-anchor': 'middle',
        'font-size': G.edgeLabelSize, fill: p.ink2,
      }, [l.text]),
    );
  }
  return h('g', {
    class: `edge edge-${e.edge.kind}${hl ? ' hl' : ''}`, 'data-key': `e:${e.id}`, 'data-edge': e.id,
    'data-element': e.edge.elementId,
  }, children);
}

// ------------------------------------------------------------------ nodes

/** Package name tab: wide enough for the bold name plus padding. */
function packageTabWidth(n: LNode): number {
  const name = n.content.header[n.content.header.length - 1];
  return Math.min(n.w, Math.max(60, textWidth(name?.text ?? '', name?.size ?? G.nameSize, true) + 16));
}

function nodeGroup(n: LNode, hl: boolean | undefined, parts: VNode[]): VNode {
  const v = n.node;
  return h('g', {
    class: `node kind-${v.kind}${v.inherited ? ' inherited' : ''}${hl ? ' hl' : ''}`, 'data-key': `n:${n.id}`, 'data-node': n.id,
    'data-element': v.elementId, transform: `translate(${r1(n.x)},${r1(n.y)})`, opacity: v.inherited ? 0.78 : undefined,
  }, parts);
}

/** Control nodes: start (dot), done (bullseye), fork/join (bar), decide/merge (diamond). */
function renderControl(n: LNode, p: Palette, hl: boolean | undefined): VNode {
  const stroke = hl ? p.highlight : p.ink;
  const w = n.w, hh = n.h;
  const parts: VNode[] = [];
  switch (n.node.keyword) {
    case 'start':
      parts.push(h('circle', { class: 'box', cx: w / 2, cy: hh / 2, r: w / 2, fill: p.ink, stroke, 'stroke-width': hl ? 2.5 : 0 }));
      break;
    case 'done':
      parts.push(
        h('circle', { class: 'box', cx: w / 2, cy: hh / 2, r: w / 2 - 0.75, fill: p.surface, stroke, 'stroke-width': 1.5 }),
        h('circle', { cx: w / 2, cy: hh / 2, r: w / 2 - 5, fill: p.ink }),
      );
      break;
    case 'fork':
    case 'join':
      parts.push(h('rect', { class: 'box', width: w, height: hh, rx: 1.5, fill: p.ink, stroke, 'stroke-width': hl ? 2.5 : 0 }));
      break;
    default:
      parts.push(h('path', { class: 'box', d: `M${w / 2},0 L${w},${hh / 2} L${w / 2},${hh} L0,${hh / 2} Z`, fill: p.surface, stroke, 'stroke-width': hl ? 2.5 : 1.3 }));
  }
  return nodeGroup(n, hl, parts);
}

/** Use case ellipse and actor stick figure, with the name. */
function renderFigure(n: LNode, p: Palette, hl: boolean | undefined): VNode {
  const stroke = hl ? p.highlight : p.border;
  const sw = hl ? 2.5 : 1.2;
  const name = n.content.header[0];
  const text = (yy: number) =>
    h('text', {
      x: r1(n.w / 2), y: r1(yy), 'text-anchor': 'middle', 'font-size': name.size, 'font-weight': 700,
      'font-style': name.italic ? 'italic' : undefined, fill: p.ink,
    }, [name.text]);
  if (shapeOf(n.node) === 'ellipse')
    return nodeGroup(n, hl, [
      h('ellipse', { class: 'box', cx: r1(n.w / 2), cy: r1(n.h / 2), rx: r1(n.w / 2), ry: r1(n.h / 2), fill: p.surface, stroke, 'stroke-width': sw }),
      text(n.h / 2 + name.size * 0.35),
    ]);
  const cx = n.w / 2;
  return nodeGroup(n, hl, [
    h('rect', { class: 'box', width: r1(n.w), height: r1(n.h), fill: 'transparent', stroke: 'none' }),
    h('path', {
      d: `M${cx},16 V34 M${cx - 13},22 H${cx + 13} M${cx},34 L${cx - 11},48 M${cx},34 L${cx + 11},48`,
      stroke, 'stroke-width': sw + 0.3, fill: 'none', 'stroke-linecap': 'round',
    }),
    h('circle', { cx, cy: 9, r: 7, fill: p.surface, stroke, 'stroke-width': sw + 0.3 }),
    text(n.h - 4),
  ]);
}

function renderNode(n: LNode, p: Palette, o: RenderOptions): VNode {
  const v = n.node;
  const c = n.content;
  const hl = o.highlight?.has(v.elementId);
  const shape = shapeOf(v);
  if (shape === 'control') return renderControl(n, p, hl);
  if (shape === 'ellipse' || shape === 'actor') return renderFigure(n, p, hl);
  const parts: VNode[] = [];
  const stroke = hl ? p.highlight : p.border;
  const sw = hl ? 2.5 : 1.2;
  const isPkg = v.kind === 'package';
  if (isPkg) {
    const tabW = packageTabWidth(n);
    parts.push(
      h('path', {
        class: 'box', d: `M0,${G.tabHeight} V0 H${r1(tabW)} V${G.tabHeight} H${r1(n.w)} V${r1(n.h)} H0 Z M0,${G.tabHeight} H${r1(tabW)}`,
        fill: p.packageFill, stroke, 'stroke-width': sw,
      }),
    );
  } else {
    parts.push(
      h('rect', {
        class: 'box', x: 0, y: 0, width: r1(n.w), height: r1(n.h),
        rx: v.definition || v.kind === 'subject' || v.kind === 'region' ? 0 : shape === 'activation' ? 3 : v.kind === 'state' ? 12 : 8,
        // regions of a parallel state: dashed separators around each region
        fill: v.kind === 'region' ? 'none' : n.container ? p.containerFill : p.surface, stroke: v.kind === 'region' && !hl ? p.ink2 : stroke,
        'stroke-width': v.kind === 'region' && !hl ? 1 : sw,
        'stroke-dasharray': v.reference ? '6 3' : v.kind === 'region' ? '5 4' : undefined,
      }),
    );
  }
  // header rows
  const oy = isPkg ? 0 : n.contentY;
  let y = oy + G.pad;
  const rows = c.header;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const isName = i === rows.length - 1;
    y += lh(r.size);
    const tx = isPkg ? 8 : n.w / 2;
    const ty = isPkg && isName ? G.tabHeight - 5 : y - lh(r.size) * 0.28;
    parts.push(
      h('text', {
        x: r1(tx), y: r1(ty), 'text-anchor': isPkg ? 'start' : 'middle', 'font-size': r.size,
        'font-weight': r.bold ? 700 : undefined, 'font-style': r.italic ? 'italic' : undefined, fill: r.muted ? p.ink2 : p.ink,
      }, [r.text]),
    );
  }
  y = oy + c.headerHeight;
  for (const comp of c.compartments) {
    y += 4;
    parts.push(h('line', { x1: 0, x2: r1(n.w), y1: r1(y), y2: r1(y), stroke: p.border, 'stroke-width': 0.8 }));
    y += lh(G.titleSize);
    parts.push(h('text', { x: r1(n.w / 2), y: r1(y - 3), 'text-anchor': 'middle', 'font-size': G.titleSize, 'font-style': 'italic', fill: p.ink2 }, [comp.title]));
    for (const row of comp.rows) {
      y += lh(G.rowSize);
      parts.push(
        h('text', {
          class: 'row', x: r1(Math.max(0, n.contentX) + G.pad), y: r1(y - 4), 'font-size': G.rowSize, fill: row.inherited ? p.ink2 : p.ink,
          'data-element': row.elementId,
        }, [row.text]),
      );
    }
    y += 2;
  }
  // collapse badge: +/- for nodes with tree children
  // collapse toggles are UI-only: not part of exported files
  if (v.childCount > 0 && !isPkg && !o.standalone)
    parts.push(
      h('g', { class: 'toggle', 'data-toggle': v.id, transform: `translate(${r1(n.w - 16)},4)` }, [
        h('rect', { width: 12, height: 12, rx: 2, fill: p.surface, stroke: p.ink2, 'stroke-width': 0.8 }),
        h('path', { d: v.collapsed ? 'M3,6 H9 M6,3 V9' : 'M3,6 H9', stroke: p.ink, 'stroke-width': 1.3 }),
      ]),
    );
  else if (v.childCount > 0 && isPkg && !o.standalone)
    parts.push(
      // right of the name tab, so it never covers the package name
      h('g', { class: 'toggle', 'data-toggle': v.id, transform: `translate(${r1(Math.min(n.w - 14, packageTabWidth(n) + 4))},3)` }, [
        h('rect', { width: 12, height: 12, rx: 2, fill: p.surface, stroke: p.ink2, 'stroke-width': 0.8 }),
        h('path', { d: v.collapsed ? 'M3,6 H9 M6,3 V9' : 'M3,6 H9', stroke: p.ink, 'stroke-width': 1.3 }),
      ]),
    );
  return nodeGroup(n, hl, parts);
}

function renderLane(l: LLane, i: number, p: Palette, down: boolean): VNode {
  const parts: VNode[] = [
    h('rect', { x: r1(l.x), y: r1(l.y), width: r1(l.w), height: r1(l.h), fill: i % 2 ? p.packageFill : 'none', opacity: 0.7 }),
  ];
  if (i > 0)
    parts.push(
      down
        ? h('line', { x1: r1(l.x), x2: r1(l.x), y1: r1(l.y), y2: r1(l.y + l.h), stroke: p.ink2, 'stroke-width': 0.8, 'stroke-dasharray': '4 3' })
        : h('line', { x1: r1(l.x), x2: r1(l.x + l.w), y1: r1(l.y), y2: r1(l.y), stroke: p.ink2, 'stroke-width': 0.8, 'stroke-dasharray': '4 3' }),
    );
  parts.push(
    down
      ? h('text', { x: r1(l.x + l.w / 2), y: r1(l.y + 14), 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: p.ink2 }, [l.label])
      : h('text', {
          x: 0, y: 0, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: p.ink2,
          transform: `translate(${r1(l.x + 13)},${r1(l.y + l.h / 2)}) rotate(-90)`,
        }, [l.label]),
  );
  return h('g', { class: 'lane', 'data-key': `l:${l.container}:${l.label}` }, parts);
}

function portArrow(port: LPort): string | undefined {
  const dir = port.node.direction;
  if (!dir) return undefined;
  const w = port.w, hh = port.h;
  // pointing outward for 'out', inward for 'in'
  const outward = { E: 0, S: 90, W: 180, N: 270 }[port.side];
  const angle = dir === 'in' ? (outward + 180) % 360 : outward;
  if (dir === 'inout') return `M2.5,${hh / 2} H${w - 2.5} M2.5,${hh / 2} l2.5,-2.5 M2.5,${hh / 2} l2.5,2.5 M${w - 2.5},${hh / 2} l-2.5,-2.5 M${w - 2.5},${hh / 2} l-2.5,2.5`;
  const rot = (x: number, y: number) => {
    const a = (angle * Math.PI) / 180;
    const cx = w / 2, cy = hh / 2;
    return `${r1(cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a))},${r1(cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a))}`;
  };
  return `M${rot(3, 3)} L${rot(9, 6)} L${rot(3, 9)} Z`;
}

function renderPort(port: LPort, p: Palette, o: RenderOptions): VNode {
  const v = port.node;
  const hl = o.highlight?.has(v.elementId);
  const arrow = portArrow(port);
  const children: VNode[] = [
    h('rect', {
      class: 'box', width: port.w, height: port.h, fill: p.surface, stroke: hl ? p.highlight : p.border, 'stroke-width': hl ? 2.5 : 1.2,
    }),
  ];
  if (arrow)
    children.push(
      h('path', {
        d: arrow, fill: v.direction === 'inout' ? 'none' : p.ink, stroke: v.direction === 'inout' ? p.ink : 'none', 'stroke-width': 1,
      }),
    );
  const g = h('g', {
    class: `port${v.inherited ? ' inherited' : ''}${hl ? ' hl' : ''}`, 'data-key': `p:${port.id}`, 'data-node': port.id,
    'data-element': v.elementId, transform: `translate(${r1(port.x)},${r1(port.y)})`, opacity: v.inherited ? 0.8 : undefined,
  }, children);
  if (!port.label) return g;
  const l = port.label;
  return h('g', { 'data-key': `pl:${port.id}` }, [
    g,
    h('text', {
      class: 'port-label', x: r1(l.x + (port.side === 'W' && l.x < port.x ? l.w : 0)), y: r1(l.y + l.h * 0.75),
      'text-anchor': port.side === 'W' && l.x < port.x ? 'end' : 'start', 'font-size': G.portLabelSize, fill: p.ink2,
      'data-element': v.elementId,
    }, [l.text]),
  ]);
}

// ------------------------------------------------------------------ document

export function renderSvg(lo: LaidOut, o: RenderOptions): VNode {
  const p = palette(o);
  const idPrefix = 'sv-';
  const kinds = new Set(lo.edges.map((e) => e.edge.kind));
  const W = Math.ceil(lo.width), H = Math.ceil(lo.height);
  const nodes = [...lo.nodes].sort((a, b) => a.node.depth - b.node.depth || (a.container === b.container ? 0 : a.container ? -1 : 1));
  const children: VNode[] = [
    h('defs', {}, markerDefs(kinds, p, idPrefix)),
    h('rect', { class: 'bg', x: 0, y: 0, width: W, height: H, fill: p.surface }),
    // containers first (a leaf only overlaps the containers it sits in), then sequence lifelines
    // (inside their frames, behind the activations), then the leaves
    h('g', { class: 'nodes' }, nodes.filter((n) => n.container).flatMap((n) => {
      // lane bands sit on their container, below its children
      const bands = (lo.lanes ?? []).filter((l) => l.container === n.id);
      return [renderNode(n, p, o), ...bands.map((l, i) => renderLane(l, i, p, (lo.options.direction ?? 'down') === 'down'))];
    })),
    h('g', { class: 'lifelines' }, lo.edges.filter((e) => e.edge.kind === 'lifeline').map((e) => renderEdge(e, p, o, idPrefix, lo.options.routing))),
    h('g', { class: 'nodes' }, nodes.filter((n) => !n.container).map((n) => renderNode(n, p, o))),
    h('g', { class: 'edges' }, lo.edges.filter((e) => e.edge.kind !== 'lifeline').map((e) => renderEdge(e, p, o, idPrefix, lo.options.routing))),
    h('g', { class: 'ports' }, lo.ports.map((pt) => renderPort(pt, p, o))),
  ];
  if (lo.note)
    children.push(
      h('g', { class: 'note' }, lo.note.lines.map((t, i) =>
        h('text', { x: r1(lo.note!.x), y: r1(lo.note!.y + 11 + i * lh(11)), 'font-size': 11, 'font-style': 'italic', fill: p.ink2 }, [t]))),
    );
  if (o.title) children.unshift(h('title', {}, [o.title]));
  return h('svg', {
    xmlns: o.standalone ? 'http://www.w3.org/2000/svg' : undefined,
    width: o.standalone ? W : undefined, height: o.standalone ? H : undefined,
    viewBox: `0 0 ${W} ${H}`, 'font-family': FONT_FAMILY,
  }, children);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function toSvgString(v: VNode | string): string {
  if (typeof v === 'string') return esc(v);
  const attrs = Object.entries(v.attrs)
    .filter(([k, val]) => val !== undefined && !k.startsWith('data-key'))
    .map(([k, val]) => ` ${k}="${esc(String(val))}"`)
    .join('');
  if (!v.children || v.children.length === 0) return `<${v.tag}${attrs}/>`;
  return `<${v.tag}${attrs}>${v.children.map(toSvgString).join('')}</${v.tag}>`;
}
