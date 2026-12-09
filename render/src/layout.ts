// Layout with ELK (layered). Produces absolute geometry for nodes, ports, edges, labels.

import type { VisibleEdge, VisibleGraph, VisibleNode } from './filter.ts';
import { straightenDetours } from './detour.ts';
import { edgeStyle } from './styles.ts';
import { textWidth, wrapText } from './text.ts';
import { isPort } from './model.ts';

export type Routing = 'orthogonal' | 'splines' | 'polyline';

export interface LayoutOptions {
  routing: Routing;
  /** Merge edges that share a port into one trunk (hyperedges) instead of separate lanes. */
  bundle: boolean;
  /** Show edge labels (item types, names). Keyword labels («satisfy») are always shown. */
  labels: boolean;
  /** Main flow direction of the layered layout. */
  direction?: 'down' | 'right';
  /** Action flow view: arrange top-level actions in swimlanes by performing part. */
  lanes?: boolean;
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

/** Swimlane band (action flow view). */
export interface LLane { x: number; y: number; w: number; h: number; label: string; container: string }

export interface LaidOut {
  width: number;
  height: number;
  nodes: LNode[];
  ports: LPort[];
  edges: LEdge[];
  lanes?: LLane[];
  /** Explanatory note drawn at the top left (e.g. derived sequence). */
  note?: { x: number; y: number; lines: string[] };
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
  /** Wrapped text (requirement text): line width range and line limit. */
  wrapMin: 200,
  wrapMax: 280,
  wrapLines: 4,
  tabHeight: 18,
} as const;

const lh = (size: number) => Math.round(size * G.lineHeight);

/** Standard blocks are this much taller than their text. */
export const BOX_HEIGHT_FACTOR = 1.2;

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

/** Drawing shape by element kind. */
export type Shape = 'box' | 'package' | 'ellipse' | 'actor' | 'control' | 'activation';

export function shapeOf(n: Pick<VisibleNode, 'kind'>): Shape {
  switch (n.kind) {
    case 'package': return 'package';
    case 'usecase': return 'ellipse';
    case 'actor': return 'actor';
    case 'control': return 'control';
    case 'activation': return 'activation';
    default: return 'box';
  }
}

/** Fixed size of control nodes (bars run across the flow direction). */
export function controlSize(n: VisibleNode, down: boolean): { w: number; h: number } {
  switch (n.keyword) {
    case 'fork':
    case 'join': return down ? { w: 90, h: 7 } : { w: 7, h: 90 };
    case 'decide':
    case 'merge': return { w: 30, h: 30 };
    default: return { w: 22, h: 22 };
  }
}

const ACTOR_FIGURE = 50;

export function measure(n: VisibleNode): Content {
  const shape = shapeOf(n);
  if (shape === 'control') return { header: [], compartments: [], width: 22, headerHeight: 0, height: 22 };
  if (shape === 'ellipse' || shape === 'actor') {
    const name = (n.shortName ? `<${n.shortName}> ` : '') + (n.name ?? '');
    const header: TextRow[] = [{ text: name, size: G.nameSize, bold: true, italic: n.isAbstract }];
    const tw = textWidth(name, G.nameSize, true);
    return shape === 'ellipse'
      ? { header, compartments: [], width: Math.ceil(tw * 1.18 + 44), headerHeight: 0, height: 48 }
      : { header, compartments: [], width: Math.ceil(Math.max(48, tw + 10)), headerHeight: 0, height: ACTOR_FIGURE + lh(G.nameSize) + 2 };
  }
  if (shape === 'activation') {
    const header: TextRow[] = [{ text: n.name ?? '', size: G.rowSize, bold: true }];
    if (n.type) header.push({ text: n.type, size: G.keywordSize, muted: true });
    const w = Math.max(...header.map((r) => textWidth(r.text, r.size, r.bold)));
    const height = 2 * 5 + header.reduce((s, r) => s + lh(r.size), 0);
    return { header, compartments: [], width: Math.ceil(w + 18), headerHeight: height, height };
  }
  const header: TextRow[] = [];
  // states inside a state machine are drawn with their name only (empty keyword)
  if (n.kind !== 'package' && n.keyword) header.push({ text: keywordText(n), size: G.keywordSize, muted: true });
  header.push({ text: nameText(n), size: G.nameSize, bold: true, italic: n.isAbstract });
  const plain = (n.compartments ?? []).filter((c) => c.lines.length > 0);
  let width = 0;
  for (const r of header) width = Math.max(width, textWidth(r.text, r.size, r.bold));
  for (const c of plain) {
    width = Math.max(width, textWidth(c.title, G.titleSize));
    if (!c.wrap) for (const l of c.lines) width = Math.max(width, textWidth(l.text, G.rowSize));
  }
  // long text wraps to the width of the rest of the box (within wrapMin..wrapMax)
  const wrapW = Math.min(G.wrapMax, Math.max(G.wrapMin, width));
  const compartments = plain.map((c) => ({
    title: c.title,
    rows: c.lines.flatMap((l) =>
      c.wrap
        ? wrapText(l.text, G.rowSize, wrapW, G.wrapLines).map((text) => ({ text, elementId: l.elementId, inherited: l.inherited }))
        : [{ text: l.text, elementId: l.elementId, inherited: l.inherited }],
    ),
  }));
  for (const c of plain) if (c.wrap) for (const r of compartments.find((x) => x.title === c.title)!.rows) width = Math.max(width, textWidth(r.text, G.rowSize));
  width = Math.min(G.maxWidth, Math.max(G.minWidth, Math.ceil(width + 2 * G.pad)));
  const headerHeight = (n.kind === 'package' ? G.tabHeight : 0) + G.pad + header.reduce((s, r) => s + lh(r.size), 0) + 2;
  let height = headerHeight;
  for (const c of compartments) height += 6 + lh(G.titleSize) + c.rows.length * lh(G.rowSize) + 2;
  height += G.pad - 2;
  return { header, compartments, width, headerHeight, height: Math.ceil(height) };
}

// ------------------------------------------------------------------ ELK

function pinSide(direction: string | undefined, down: boolean): string {
  if (direction === 'in') return down ? 'NORTH' : 'WEST';
  if (direction === 'out') return down ? 'SOUTH' : 'EAST';
  return down ? 'EAST' : 'SOUTH';
}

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
  const pinsBySide = g.view === 'action';

  const build = (n: VisibleNode): any => {
    const c = measure(n);
    contents.set(n.id, c);
    const children = (kids.get(n.id) ?? []).filter((k) => !isPort(k));
    const ports = (kids.get(n.id) ?? []).filter((k) => isPort(k));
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
      // blocks get 20 % extra height (text centred) so connector ends and markers on the
      // border keep clear of the text
      en.height = shapeOf(n) === 'box' ? Math.round(c.height * BOX_HEIGHT_FACTOR) : c.height;
      if (shapeOf(n) === 'control') {
        const cs = controlSize(n, down);
        en.width = cs.w;
        en.height = cs.h;
      }
      if (ports.length) {
        en.labels = [{ id: `${n.id}$label`, text: ' ', width: c.width, height: c.height }];
        en.layoutOptions['elk.nodeLabels.placement'] = '[H_CENTER, V_CENTER, INSIDE]';
        en.layoutOptions['elk.nodeSize.constraints'] = '[NODE_LABELS, PORTS, PORT_LABELS, MINIMUM_SIZE]';
        en.layoutOptions['elk.nodeSize.minimum'] = `(${c.width}, ${en.height})`;
        en.layoutOptions['elk.nodeLabels.padding'] = '[top=2,left=4,bottom=2,right=4]';
      }
    }
    if (ports.length && pinsBySide) {
      // action pins: inputs on the incoming side, outputs on the outgoing side
      en.layoutOptions['elk.portConstraints'] = 'FIXED_SIDE';
      if (isContainer) {
        const top = c.height + 8 + PORT_BAND;
        en.layoutOptions['elk.padding'] = `[top=${top},left=18,bottom=${18 + PORT_BAND},right=18]`;
      }
    } else if (ports.length) {
      en.layoutOptions['elk.portConstraints'] = 'FREE';
    }
    if (ports.length) {
      en.layoutOptions['elk.portLabels.placement'] = '[INSIDE]';
      en.layoutOptions['elk.spacing.portPort'] = '14';
      en.ports = ports.map((p) => {
        const text = portLabelText(p);
        return {
          id: p.id,
          width: G.port,
          height: G.port,
          layoutOptions: {
            'elk.port.borderOffset': `-${G.port / 2}`,
            ...(pinsBySide ? { 'elk.port.side': pinSide(p.direction, down) } : {}),
          },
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
    children: (kids.get(undefined) ?? []).filter((k) => !isPort(k)).map(build),
    edges: [],
  };
  Object.assign(root.layoutOptions, opt.elk ?? {});

  // edge containment: lowest common ancestor of the endpoints' owning nodes
  const ownerOf = (id: string) => {
    const n = byId.get(id)!;
    return isPort(n) ? n.parent! : n.id;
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
    // an edge between a container's own pin and something inside it runs against the flow when
    // the pin is an output (or the target pin an input): lay it out the other way round
    const ancestorOf = (anc: string, id: string) => chain(id).includes(anc);
    const sn = byId.get(e.source)!, tn = byId.get(e.target)!;
    const againstPins =
      (isPort(sn) && sn.direction === 'out' && sn.parent !== undefined && ancestorOf(sn.parent, b) && sn.parent !== b) ||
      (isPort(tn) && tn.direction === 'in' && tn.parent !== undefined && ancestorOf(tn.parent, a) && tn.parent !== a);
    const reversed = (down && edgeStyle(e.kind).upward === true) !== againstPins;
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

  const pristine = opt.lanes && pinsBySide ? structuredClone(root) : null;
  let res = await elk.layout(root);
  let laneInfo: LaneInfo | null = null;
  if (pristine) {
    laneInfo = assignLanes(pristine, res, g, kids, down);
    if (laneInfo) res = await elk.layout(pristine);
  }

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
        contentY: lab ? lab.y : en.children?.length ? (en.ports?.length ? PORT_BAND : 0) : (en.height - content.height) / 2,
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

  if (laneInfo && opt.routing === 'orthogonal') straightenDetours(edgesOut, nodesOut, portsOut, down);
  const lanes = laneInfo ? laneBands(laneInfo, nodesOut, down) : undefined;
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { width: res.width ?? 0, height: res.height ?? 0, nodes: nodesOut, ports: portsOut, edges: edgesOut, lanes, options: opt, ms: Math.round(t1 - t0) };
}

// ------------------------------------------------------------------ swimlanes

interface LaneInfo {
  /** Lane container id → lanes in order, each with its top-level member node ids. */
  containers: Map<string, { label: string; members: string[] }[]>;
}

const UNALLOCATED = '(not performed)';
// Semi-interactive crossing minimisation keeps the lane order within each layer; interactive
// node placement keeps the lane columns. (Fully interactive layering breaks hierarchical ports.)
const LANE_STRATEGIES: Record<string, string> = {
  'elk.layered.crossingMinimization.semiInteractive': 'true',
  'elk.layered.nodePlacement.strategy': 'INTERACTIVE',
};
const LANE_PAD = 22;

/**
 * Lanes run along the flow: columns in a top-down layout, rows in a left-to-right one. The
 * first ELK pass gives layers and a crossing-minimised order; here the top-level actions of
 * each container are moved into their lane's column (keeping their layer), and the second
 * pass runs ELK's interactive strategies, which keep that order and route the edges.
 */
function assignLanes(input: any, res: any, g: VisibleGraph, kids: Map<string | undefined, VisibleNode[]>, down: boolean): LaneInfo | null {
  const placed = new Map<string, any>();
  const index = (en: any) => {
    placed.set(en.id, en);
    for (const c of en.children ?? []) index(c);
  };
  index(res);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const inl = down ? 'x' : 'y';
  const lay = down ? 'y' : 'x';
  const size = (en: any, axis: 'x' | 'y') => (axis === 'x' ? en.width : en.height);

  // every node starts from its first-pass position (interactive strategies read them)
  const copy = (en: any) => {
    const r = placed.get(en.id);
    if (r && en.id !== '$root') {
      en.x = r.x;
      en.y = r.y;
    }
    for (const c of en.children ?? []) copy(c);
  };
  copy(input);

  const laneOfSubtree = (id: string): string | undefined => {
    const n = byId.get(id);
    if (n?.lane) return n.lane;
    const count = new Map<string, number>();
    const stack = [...(kids.get(id) ?? [])];
    while (stack.length) {
      const k = stack.pop()!;
      if (k.lane) count.set(k.lane, (count.get(k.lane) ?? 0) + 1);
      stack.push(...(kids.get(k.id) ?? []));
    }
    let best: string | undefined;
    for (const [l, c] of count) if (!best || c > count.get(best)!) best = l;
    return best;
  };

  const info: LaneInfo = { containers: new Map() };
  for (const top of input.children ?? []) {
    const children: any[] = (top.children ?? []).filter((c: any) => placed.has(c.id));
    if (children.length < 2) continue;
    const lane = new Map<string, string | undefined>(children.map((c) => [c.id, laneOfSubtree(c.id)]));
    if (new Set([...lane.values()].filter(Boolean)).size < 2) continue;
    // the container's own pins keep their first-pass place (otherwise they start at 0,0)
    const tr = placed.get(top.id);
    for (const p of top.ports ?? []) {
      const q = (tr.ports ?? []).find((x: any) => x.id === p.id);
      if (q) {
        p.x = q.x;
        p.y = q.y;
      }
    }

    // unassigned nodes (control nodes, unperformed actions) join a neighbour's lane
    const topOf = (id: string): string | undefined => {
      let cur: string | undefined = id;
      while (cur) {
        const n = byId.get(cur);
        if (!n) return undefined;
        if (n.parent === top.id && lane.has(cur)) return cur;
        cur = n.parent;
      }
      return undefined;
    };
    const pred = new Map<string, string[]>();
    const succ = new Map<string, string[]>();
    for (const e of g.edges) {
      const a = topOf(e.source), b = topOf(e.target);
      if (!a || !b || a === b) continue;
      (succ.get(a) ?? succ.set(a, []).get(a)!).push(b);
      (pred.get(b) ?? pred.set(b, []).get(b)!).push(a);
    }
    for (let round = 0; round < 4; round++)
      for (const c of children) {
        if (lane.get(c.id)) continue;
        const from = [...(pred.get(c.id) ?? []), ...(succ.get(c.id) ?? [])].map((x) => lane.get(x)).find(Boolean);
        if (from) lane.set(c.id, from);
      }
    for (const c of children) if (!lane.get(c.id)) lane.set(c.id, UNALLOCATED);

    // first-pass layers: overlapping extents along the flow axis
    const sorted = [...children].sort((a, b) => placed.get(a.id)[lay] - placed.get(b.id)[lay]);
    const layers: any[][] = [];
    let end = -Infinity;
    for (const c of sorted) {
      const r = placed.get(c.id);
      if (r[lay] >= end - 1) layers.push([]);
      layers[layers.length - 1].push(c);
      end = Math.max(end, r[lay] + size(r, lay));
    }

    // lane order: shortest total cross-lane edge length (exact up to 8 lanes), ties and larger
    // cases by mean first-pass position (ELK's crossing-minimised order)
    const labels = [...new Set(children.map((c) => lane.get(c.id)!))];
    const mean = (l: string) => {
      const xs = children.filter((c) => lane.get(c.id) === l).map((c) => placed.get(c.id)[inl] + size(placed.get(c.id), inl) / 2);
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    labels.sort((a, b) => mean(a) - mean(b));
    const weight = new Map<string, number>();
    for (const [a, bs] of succ) for (const b of bs) {
      const la = lane.get(a)!, lb = lane.get(b)!;
      if (la !== lb) weight.set(`${la}|${lb}`, (weight.get(`${la}|${lb}`) ?? 0) + 1);
    }
    if (labels.length <= 8 && weight.size) {
      const cost = (order: string[]) => {
        const pos = new Map(order.map((l, i) => [l, i]));
        let c = 0;
        for (const [k, w] of weight) {
          const [a, b] = k.split('|');
          c += Math.abs(pos.get(a)! - pos.get(b)!) * w;
        }
        return c;
      };
      let best = [...labels];
      let bestCost = cost(best);
      const permute = (prefix: string[], rest: string[]) => {
        if (!rest.length) {
          const c = cost(prefix);
          if (c < bestCost) [best, bestCost] = [[...prefix], c];
          return;
        }
        for (let i = 0; i < rest.length; i++) permute([...prefix, rest[i]], [...rest.slice(0, i), ...rest.slice(i + 1)]);
      };
      permute([], labels);
      labels.splice(0, labels.length, ...best);
    }

    const gap = 28;
    const colW = new Map<string, number>();
    for (const l of labels) {
      let w = textWidth(l, 11, true);
      for (const layer of layers) {
        const ms = layer.filter((c) => lane.get(c.id) === l);
        if (ms.length) w = Math.max(w, ms.reduce((s, c) => s + size(placed.get(c.id), inl), 0) + gap * (ms.length - 1));
      }
      colW.set(l, w + 2 * LANE_PAD);
    }
    let cursor = 18;
    const start = new Map<string, number>();
    for (const l of labels) {
      start.set(l, cursor);
      cursor += colW.get(l)!;
    }
    for (const layer of layers)
      for (const l of labels) {
        const ms = layer.filter((c) => lane.get(c.id) === l).sort((a, b) => placed.get(a.id)[inl] - placed.get(b.id)[inl]);
        if (!ms.length) continue;
        const total = ms.reduce((s, c) => s + size(placed.get(c.id), inl), 0) + gap * (ms.length - 1);
        let p = start.get(l)! + (colW.get(l)! - total) / 2;
        for (const c of ms) {
          c[inl] = p;
          p += size(placed.get(c.id), inl) + gap;
        }
      }
    // room for the lane headers above the actions
    if (down) top.layoutOptions['elk.padding'] = String(top.layoutOptions['elk.padding']).replace(/top=(\d+)/, (_m: string, v: string) => `top=${Number(v) + 22}`);
    else top.layoutOptions['elk.padding'] = String(top.layoutOptions['elk.padding']).replace(/left=(\d+)/, (_m: string, v: string) => `left=${Number(v) + 18}`);
    // (no minimum size here: with interactive placement ELK applies it with width and height
    // swapped; the lane columns already span the container through the node positions)
    info.containers.set(top.id, labels.map((l) => ({ label: l, members: children.filter((c) => lane.get(c.id) === l).map((c) => c.id) })));
  }
  if (!info.containers.size) return null;
  // hierarchy-aware strategies must be the same on every compound node
  const interactive = (en: any) => {
    if (!en.children?.length) return;
    Object.assign((en.layoutOptions ??= {}), LANE_STRATEGIES);
    for (const c of en.children) interactive(c);
  };
  interactive(input);
  // centre labels become extra layers whose nodes have no position here (and would be parked
  // at the far side); end labels need no layer
  const endLabels = (en: any) => {
    for (const e of en.edges ?? []) for (const l of e.labels ?? []) l.layoutOptions = { 'elk.edgeLabels.placement': 'TAIL' };
    for (const c of en.children ?? []) endLabels(c);
  };
  endLabels(input);
  return info;
}

/** Bands between the lanes' member extents, inside their container. */
function laneBands(info: LaneInfo, nodes: LNode[], down: boolean): LLane[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: LLane[] = [];
  for (const [cid, lanes] of info.containers) {
    const c = byId.get(cid);
    if (!c) continue;
    const ext = lanes.map((l) => {
      const ms = l.members.map((m) => byId.get(m)).filter((m): m is LNode => !!m);
      const lo = Math.min(...ms.map((m) => (down ? m.x : m.y)));
      const hi = Math.max(...ms.map((m) => (down ? m.x + m.w : m.y + m.h)));
      return { lo, hi };
    });
    const cStart = down ? c.x : c.y;
    const cEnd = down ? c.x + c.w : c.y + c.h;
    const bounds = [cStart + 6];
    for (let i = 0; i + 1 < ext.length; i++) bounds.push((ext[i].hi + ext[i + 1].lo) / 2);
    bounds.push(cEnd - 6);
    const head = c.contentY + c.content.height + 2;
    for (let i = 0; i < lanes.length; i++) {
      const a = bounds[i], b = bounds[i + 1];
      out.push(
        down
          ? { x: a, y: c.y + head, w: b - a, h: c.h - head - 6, label: lanes[i].label, container: cid }
          : { x: c.x + 6, y: a, w: c.w - 12, h: b - a, label: lanes[i].label, container: cid },
      );
    }
  }
  return out;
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
    if (isPort(n)) {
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
