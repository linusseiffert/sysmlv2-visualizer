// Layout with ELK (layered). Produces absolute geometry for nodes, ports, edges, labels.

import type { VisibleEdge, VisibleGraph, VisibleNode } from './filter.ts';
import { edgeStyle } from './styles.ts';
import { textWidth } from './text.ts';

export type Routing = 'orthogonal' | 'splines' | 'polyline';

export interface LayoutOptions {
  routing: Routing;
  /** Merge edges that share a port into one trunk (hyperedges) instead of separate lanes. */
  bundle: boolean;
  /** Show edge labels (item types, names). Keyword labels («satisfy») are always shown. */
  labels: boolean;
  /** Main flow direction of the layered layout. */
  direction?: 'down' | 'right';
  /** Raw ELK option overrides (advanced tuning). */
  elk?: Record<string, string>;
}

/** Minimal ELK interface (elkjs bundled or worker API). */
export interface ElkLike {
  layout(graph: any, args?: any): Promise<any>;
}

export interface Pt { x: number; y: number }
export interface LLabel { x: number; y: number; w: number; h: number; text: string }

export interface TextRow { text: string; size: number; bold?: boolean; italic?: boolean; muted?: boolean }

export interface Content {
  header: TextRow[];
  compartments: { title: string; rows: { text: string; elementId?: string; inherited?: boolean }[] }[];
  width: number;
  headerHeight: number;
  height: number;
}

export interface LNode {
  id: string;
  x: number; y: number; w: number; h: number;
  node: VisibleNode;
  /** Drawn as a container with visible children inside. */
  container: boolean;
  content: Content;
  /** Offset of the text block inside the node (leaf nodes with inside port labels). */
  contentX: number;
  contentY: number;
}

export interface LPort {
  id: string;
  x: number; y: number; w: number; h: number;
  side: 'N' | 'S' | 'E' | 'W';
  node: VisibleNode;
  label?: LLabel;
}

export interface LEdge {
  id: string;
  points: Pt[];
  /** Points are a cubic bezier chain (start, c1, c2, end, c1, c2, end, ...). */
  spline: boolean;
  /** Drawn direction is target → source (layout was done against an upward edge). */
  reversed: boolean;
  labels: LLabel[];
  junctions: Pt[];
  edge: VisibleEdge;
}

export interface LaidOut {
  width: number;
  height: number;
  nodes: LNode[];
  ports: LPort[];
  edges: LEdge[];
  options: LayoutOptions;
  ms: number;
}

// ------------------------------------------------------------------ geometry constants

export const G = {
  pad: 8,
  keywordSize: 10,
  nameSize: 12,
  titleSize: 10,
  rowSize: 11,
  lineHeight: 1.4,
  port: 12,
  portLabelSize: 10,
  edgeLabelSize: 10,
  minWidth: 90,
  maxWidth: 420,
  tabHeight: 18,
} as const;

const lh = (size: number) => Math.round(size * G.lineHeight);

export function nameText(n: VisibleNode): string {
  const short = n.shortName ? `<${n.shortName}> ` : '';
  const inh = n.inherited ? '^' : '';
  if (n.definition || n.kind === 'package') return `${short}${n.name ?? ''}`;
  return `${inh}${short}${n.name ?? ''}${n.type ? ' : ' + n.type : ''}${n.multiplicity ? ' ' + n.multiplicity : ''}`;
}

export function keywordText(n: VisibleNode): string {
  let kw = n.keyword;
  if (n.reference && !kw.startsWith('ref')) kw = 'ref ' + kw;
  if (n.isAbstract) kw = 'abstract ' + kw;
  return `«${kw}»`;
}

export function portLabelText(n: VisibleNode): string {
  return `${n.inherited ? '^' : ''}${n.name ?? ''}${n.multiplicity ? ' ' + n.multiplicity : ''}`;
}

export function measure(n: VisibleNode): Content {
  const header: TextRow[] = [];
  if (n.kind !== 'package') header.push({ text: keywordText(n), size: G.keywordSize, muted: true });
  header.push({ text: nameText(n), size: G.nameSize, bold: true, italic: n.isAbstract });
  const compartments = (n.compartments ?? [])
    .filter((c) => c.lines.length > 0)
    .map((c) => ({ title: c.title, rows: c.lines.map((l) => ({ text: l.text, elementId: l.elementId, inherited: l.inherited })) }));
  let width = 0;
  for (const r of header) width = Math.max(width, textWidth(r.text, r.size, r.bold));
  for (const c of compartments) {
    width = Math.max(width, textWidth(c.title, G.titleSize));
    for (const r of c.rows) width = Math.max(width, textWidth(r.text, G.rowSize));
  }
  width = Math.min(G.maxWidth, Math.max(G.minWidth, Math.ceil(width + 2 * G.pad)));
  const headerHeight = (n.kind === 'package' ? G.tabHeight : 0) + G.pad + header.reduce((s, r) => s + lh(r.size), 0) + 2;
  let height = headerHeight;
  for (const c of compartments) height += 6 + lh(G.titleSize) + c.rows.length * lh(G.rowSize) + 2;
  height += G.pad - 2;
  return { header, compartments, width, headerHeight, height: Math.ceil(height) };
}

// ------------------------------------------------------------------ ELK

function labelText(e: VisibleEdge, withLabels: boolean): string | undefined {
  const st = edgeStyle(e.kind);
  const parts: string[] = [];
  if (st.keyword) parts.push(`«${st.keyword}»`);
  if (withLabels && e.label) parts.push(e.label);
  if (e.count > 1) parts.push(`×${e.count}`);
  return parts.length ? parts.join(' ') : undefined;
}

export async function layoutGraph(g: VisibleGraph, opt: LayoutOptions, elk: ElkLike): Promise<LaidOut> {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const kids = new Map<string | undefined, VisibleNode[]>();
  for (const n of g.nodes) {
    const p = n.parent && byId.has(n.parent) ? n.parent : undefined;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p)!.push(n);
  }
  const contents = new Map<string, Content>();
  const elkNodes = new Map<string, any>();
  const down = (opt.direction ?? 'down') === 'down';
  const PORT_BAND = lh(G.portLabelSize) + 4; // room for inside port labels along a container's top edge

  const build = (n: VisibleNode): any => {
    const c = measure(n);
    contents.set(n.id, c);
    const children = (kids.get(n.id) ?? []).filter((k) => k.kind !== 'port');
    const ports = (kids.get(n.id) ?? []).filter((k) => k.kind === 'port');
    const isContainer = children.length > 0;
    const en: any = { id: n.id, labels: [], ports: [], children: [], edges: [], layoutOptions: {} as Record<string, string> };
    if (isContainer) {
      const top = c.height + 8 + (ports.length ? PORT_BAND : 0);
      en.layoutOptions['elk.padding'] = `[top=${top},left=18,bottom=18,right=18]`;
      en.layoutOptions['elk.nodeSize.constraints'] = '[MINIMUM_SIZE]';
      en.layoutOptions['elk.nodeSize.minimum'] = `(${c.width + 40}, ${c.height + 20})`;
      en.children = children.map(build);
    } else {
      en.width = c.width;
      en.height = c.height;
      if (ports.length) {
        en.labels = [{ id: `${n.id}$label`, text: ' ', width: c.width, height: c.height }];
        en.layoutOptions['elk.nodeLabels.placement'] = '[H_CENTER, V_CENTER, INSIDE]';
        en.layoutOptions['elk.nodeSize.constraints'] = '[NODE_LABELS, PORTS, PORT_LABELS, MINIMUM_SIZE]';
        en.layoutOptions['elk.nodeSize.minimum'] = `(${c.width}, ${c.height})`;
        en.layoutOptions['elk.nodeLabels.padding'] = '[top=2,left=4,bottom=2,right=4]';
      }
    }
    if (ports.length) {
      en.layoutOptions['elk.portConstraints'] = 'FREE';
      en.layoutOptions['elk.portLabels.placement'] = '[INSIDE]';
      en.layoutOptions['elk.spacing.portPort'] = '14';
      en.ports = ports.map((p) => {
        const text = portLabelText(p);
        return {
          id: p.id,
          width: G.port,
          height: G.port,
          layoutOptions: { 'elk.port.borderOffset': `-${G.port / 2}` },
          labels: text ? [{ text, width: Math.ceil(textWidth(text, G.portLabelSize)), height: lh(G.portLabelSize) }] : [],
        };
      });
    }
    elkNodes.set(n.id, en);
    return en;
  };

  const root: any = {
    id: '$root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': down ? 'DOWN' : 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.json.edgeCoords': 'CONTAINER',
      'elk.edgeRouting': opt.routing.toUpperCase(),
      'elk.layered.edgeRouting.splines.mode': 'CONSERVATIVE',
      'elk.layered.mergeEdges': String(opt.bundle),
      'elk.layered.mergeHierarchyEdges': String(opt.bundle),
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.thoroughness': '25',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.unnecessaryBendpoints': 'false',
      'elk.spacing.nodeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '56',
      'elk.spacing.edgeEdge': '12',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '12',
      'elk.spacing.edgeNode': '18',
      'elk.layered.spacing.edgeNodeBetweenLayers': '18',
      'elk.spacing.edgeLabel': '3',
      'elk.spacing.labelPortHorizontal': '3',
      'elk.spacing.labelPortVertical': '2',
      'elk.spacing.componentComponent': '40',
      'elk.edgeLabels.placement': 'CENTER',
      'elk.layered.edgeLabels.centerLabelPlacementStrategy': 'MEDIAN_LAYER',
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: (kids.get(undefined) ?? []).filter((k) => k.kind !== 'port').map(build),
    edges: [],
  };
  Object.assign(root.layoutOptions, opt.elk ?? {});

  // edge containment: lowest common ancestor of the endpoints' owning nodes
  const ownerOf = (id: string) => {
    const n = byId.get(id)!;
    return n.kind === 'port' ? n.parent! : n.id;
  };
  const chain = (id: string | undefined): string[] => {
    const out: string[] = [];
    let cur = id;
    while (cur && byId.has(cur)) {
      out.unshift(cur);
      const p = byId.get(cur)!.parent;
      cur = p && byId.has(p) ? p : undefined;
    }
    return out;
  };
  const reversedIds = new Set<string>();
  for (const e of g.edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    const a = ownerOf(e.source);
    const b = ownerOf(e.target);
    const ca = chain(a);
    const cb = chain(b);
    let i = 0;
    while (i < ca.length && i < cb.length && ca[i] === cb[i]) i++;
    let container: string | undefined = i > 0 ? ca[i - 1] : undefined;
    // container must be a real ancestor of both endpoint owners unless one contains the other
    if (container === a && container === b) container = byId.get(a)!.parent;
    else if (container === a && e.source === a) container = byId.get(a)!.parent; // node-to-descendant edge
    else if (container === b && e.target === b) container = byId.get(b)!.parent;
    const reversed = down && edgeStyle(e.kind).upward === true;
    if (reversed) reversedIds.add(e.id);
    const text = labelText(e, opt.labels);
    const ee: any = {
      id: e.id,
      sources: [reversed ? e.target : e.source],
      targets: [reversed ? e.source : e.target],
      labels: text ? [{ text, width: Math.ceil(textWidth(text, G.edgeLabelSize)) + 6, height: lh(G.edgeLabelSize) + 2 }] : [],
    };
    const host = container && elkNodes.get(container) && elkNodes.get(container).children?.length ? elkNodes.get(container) : root;
    host.edges.push(ee);
  }

  const res = await elk.layout(root);

  // ------------------------------------------------------------------ to absolute coordinates
  const nodesOut: LNode[] = [];
  const portsOut: LPort[] = [];
  const edgesOut: LEdge[] = [];
  const abs = new Map<string, Pt>();
  abs.set('$root', { x: 0, y: 0 });
  const edgeById = new Map(g.edges.map((e) => [e.id, e]));

  const walk = (en: any, ox: number, oy: number) => {
    const x = ox + (en.x ?? 0);
    const y = oy + (en.y ?? 0);
    abs.set(en.id, { x, y });
    if (en.id !== '$root') {
      const n = byId.get(en.id)!;
      const lab = en.labels?.[0];
      const content = contents.get(en.id)!;
      nodesOut.push({
        id: en.id, x, y, w: en.width, h: en.height, node: n, container: (en.children?.length ?? 0) > 0, content,
        contentX: lab ? lab.x : (en.width - content.width) / 2,
        contentY: lab ? lab.y : (en.children?.length && en.ports?.length ? PORT_BAND : 0),
      });
      for (const p of en.ports ?? []) {
        const px = x + p.x;
        const py = y + p.y;
        const cx = p.x + p.width / 2;
        const cy = p.y + p.height / 2;
        const dl = cx, dr = en.width - cx, dt = cy, db = en.height - cy;
        const m = Math.min(dl, dr, dt, db);
        const side = m === dl ? 'W' : m === dr ? 'E' : m === dt ? 'N' : 'S';
        const lab = p.labels?.[0];
        portsOut.push({
          id: p.id, x: px, y: py, w: p.width, h: p.height, side, node: byId.get(p.id)!,
          label: lab ? { x: px + lab.x, y: py + lab.y, w: lab.width, h: lab.height, text: lab.text } : undefined,
        });
      }
    }
    for (const c of en.children ?? []) walk(c, x, y);
  };
  walk(res, 0, 0);

  const walkEdges = (en: any) => {
    const o = abs.get(en.id) ?? { x: 0, y: 0 };
    for (const ee of en.edges ?? []) {
      const e = edgeById.get(ee.id);
      if (!e || !ee.sections?.length) continue;
      const pts: Pt[] = [];
      const junctions: Pt[] = [];
      for (const s of ee.sections) {
        const seq = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint];
        for (const p of seq) {
          const q = { x: o.x + p.x, y: o.y + p.y };
          const last = pts[pts.length - 1];
          if (!last || last.x !== q.x || last.y !== q.y) pts.push(q);
        }
      }
      for (const j of ee.junctionPoints ?? []) junctions.push({ x: o.x + j.x, y: o.y + j.y });
      const spline = opt.routing === 'splines' && ee.sections.length === 1 && (pts.length - 1) % 3 === 0 && pts.length > 2;
      edgesOut.push({
        id: e.id,
        points: pts,
        spline,
        reversed: reversedIds.has(e.id),
        junctions,
        labels: (ee.labels ?? []).map((l: any) => ({ x: o.x + l.x, y: o.y + l.y, w: l.width, h: l.height, text: l.text })),
        edge: e,
      });
    }
    for (const c of en.children ?? []) walkEdges(c);
  };
  walkEdges(res);

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { width: res.width ?? 0, height: res.height ?? 0, nodes: nodesOut, ports: portsOut, edges: edgesOut, options: opt, ms: Math.round(t1 - t0) };
}

/**
 * "Lock layout": reuse a previous layout when the new visible graph only removes things.
 * Returns null if anything visible now has no geometry in the previous layout.
 */
export function reuseLayout(prev: LaidOut, g: VisibleGraph, opt: LayoutOptions): LaidOut | null {
  const nodes = new Map(prev.nodes.map((n) => [n.id, n]));
  const ports = new Map(prev.ports.map((p) => [p.id, p]));
  const edges = new Map(prev.edges.map((e) => [e.id, e]));
  const outNodes: LNode[] = [];
  const outPorts: LPort[] = [];
  const outEdges: LEdge[] = [];
  for (const n of g.nodes) {
    if (n.kind === 'port') {
      const p = ports.get(n.id);
      if (!p) return null;
      outPorts.push({ ...p, node: n });
    } else {
      const ln = nodes.get(n.id);
      if (!ln) return null;
      outNodes.push({ ...ln, node: n });
    }
  }
  const containers = new Set(g.nodes.map((n) => n.parent).filter(Boolean));
  for (const ln of outNodes) ln.container = ln.container && containers.has(ln.id);
  for (const e of g.edges) {
    const le = edges.get(e.id);
    if (!le) return null;
    outEdges.push({ ...le, edge: e });
  }
  if (opt.routing !== prev.options.routing || opt.bundle !== prev.options.bundle || opt.labels !== prev.options.labels) return null;
  return { ...prev, nodes: outNodes, ports: outPorts, edges: outEdges, ms: 0 };
}
