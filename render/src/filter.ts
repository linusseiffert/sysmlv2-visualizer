// Client-side view filtering: depth, collapse, element kinds, edge kinds, compact
// composition. Pure and fast (no layout), so toggles respond immediately.

import type { Compartment, Diagram, DiagramEdge, DiagramNode } from './model.ts';
import { isPort } from './model.ts';

export interface FilterOptions {
  /** Maximum depth shown (nodes with depth > maxDepth are hidden). */
  maxDepth: number;
  /** Node ids whose tree children are hidden. */
  collapsed: ReadonlySet<string>;
  /** Element kinds to hide (see NODE_KINDS). */
  hiddenKinds: ReadonlySet<string>;
  /** Edge kinds to hide (see EDGE_STYLES). */
  hiddenEdgeKinds: ReadonlySet<string>;
  /** General view: fold usages into their owner and draw def-to-def composition edges. */
  compact: boolean;
}

export interface VisibleNode extends DiagramNode {
  /** Number of tree children (visible or not); > 0 means the node can be collapsed. */
  childCount: number;
  collapsed: boolean;
}

export interface VisibleEdge extends DiagramEdge {
  /** Endpoints were moved to a visible ancestor because the original ones are hidden. */
  lifted: boolean;
  /** Number of original edges merged into this one (lifted duplicates). */
  count: number;
}

export interface VisibleGraph {
  view: string;
  note?: string;
  overview?: boolean;
  nodes: VisibleNode[];
  edges: VisibleEdge[];
  /** Deepest depth present in the diagram (for the slider range). */
  maxDepthAvailable: number;
  /** Edge kinds and node kinds present before filtering (for the legend). */
  edgeKinds: Map<string, number>;
  nodeKinds: Map<string, number>;
}

export function maxDepthOf(d: Diagram): number {
  let m = 0;
  for (const n of d.nodes) if (n.depth > m) m = n.depth;
  return m;
}

export function filterDiagram(d: Diagram, opt: FilterOptions): VisibleGraph {
  let nodes = d.nodes;
  let edges = d.edges;
  if (opt.compact && d.view === 'general') ({ nodes, edges } = compactComposition(nodes, edges));

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const childCount = new Map<string, number>();
  for (const n of nodes) if (n.treeParent && n.kind !== '$folded') childCount.set(n.treeParent, (childCount.get(n.treeParent) ?? 0) + 1);

  const edgeKinds = new Map<string, number>();
  for (const e of edges) edgeKinds.set(e.kind, (edgeKinds.get(e.kind) ?? 0) + 1);
  const nodeKinds = new Map<string, number>();
  for (const n of nodes) if (n.kind !== '$folded') nodeKinds.set(n.kind, (nodeKinds.get(n.kind) ?? 0) + 1);

  // visibility (memoized recursion over parent and treeParent)
  const vis = new Map<string, boolean>();
  const visible = (id: string | undefined): boolean => {
    if (!id) return true;
    const cached = vis.get(id);
    if (cached !== undefined) return cached;
    const n = byId.get(id);
    let v = false;
    if (n) {
      vis.set(id, false); // cycle guard
      v =
        n.kind !== '$folded' &&
        !opt.hiddenKinds.has(n.kind) &&
        n.depth <= opt.maxDepth &&
        (!n.treeParent || (visible(n.treeParent) && !opt.collapsed.has(n.treeParent))) &&
        (!n.parent || visible(n.parent));
    }
    vis.set(id, v);
    return v;
  };

  const outNodes: VisibleNode[] = [];
  for (const n of nodes)
    if (visible(n.id))
      outNodes.push({ ...n, childCount: childCount.get(n.id) ?? 0, collapsed: opt.collapsed.has(n.id) });

  // a hidden endpoint is replaced by its nearest visible ancestor
  const lift = (id: string): string | undefined => {
    let cur = byId.get(id);
    const seen = new Set<string>();
    while (cur && !visible(cur.id) && !seen.has(cur.id)) {
      seen.add(cur.id);
      const next = isPort(cur) ? (cur.parent ?? cur.treeParent) : (cur.treeParent ?? cur.parent);
      cur = next ? byId.get(next) : undefined;
    }
    return cur && visible(cur.id) ? cur.id : undefined;
  };
  const owner = (id: string) => {
    const n = byId.get(id);
    return n && isPort(n) ? n.parent : id;
  };
  const isAncestor = (anc: string, id: string): boolean => {
    let cur: string | undefined = byId.get(id)?.parent;
    while (cur) {
      if (cur === anc) return true;
      cur = byId.get(cur)?.parent;
    }
    return false;
  };

  const outEdges: VisibleEdge[] = [];
  const merged = new Map<string, VisibleEdge>();
  for (const e of edges) {
    if (opt.hiddenEdgeKinds.has(e.kind)) continue;
    const s = lift(e.source);
    const t = lift(e.target);
    // a self transition is kept; an edge that only becomes a loop by lifting is dropped
    if (!s || !t || (s === t && (e.source !== e.target || s !== e.source))) continue;
    const lifted = s !== e.source || t !== e.target;
    if (lifted) {
      // an edge from a port to its own (collapsed) owner, or into a container it sits on, carries no information
      const so = owner(s)!;
      const to = owner(t)!;
      if (so === to || s === to || t === so || isAncestor(s, t) || isAncestor(t, s)) continue;
      const key = `${e.kind}|${s}|${t}`;
      const prev = merged.get(key);
      if (prev) {
        prev.count++;
        if (prev.label !== e.label) prev.label = undefined;
        continue;
      }
      const ve: VisibleEdge = { ...e, id: `lifted:${key}`, source: s, target: t, lifted: true, count: 1 };
      merged.set(key, ve);
      outEdges.push(ve);
    } else {
      outEdges.push({ ...e, lifted: false, count: 1 });
    }
  }

  return {
    view: d.view,
    note: d.note,
    overview: d.overview,
    nodes: outNodes,
    edges: outEdges,
    maxDepthAvailable: maxDepthOf(d),
    edgeKinds,
    nodeKinds,
  };
}

const USAGE_TITLE: Record<string, string> = {
  part: 'parts',
  item: 'items',
  action: 'actions',
  state: 'states',
  requirement: 'requirements',
  usecase: 'use cases',
  occurrence: 'occurrences',
  constraint: 'constraints',
};

/**
 * Compact (BDD-like) form of the general view: a usage owned by a definition or usage
 * becomes a compartment line of its owner, and owner →◆ definition-of-usage edges replace
 * owner →◆ usage → definition chains. Usages nested in folded usages are dropped (they are
 * still listed in their own definition).
 */
export function compactComposition(nodes: DiagramNode[], edges: DiagramEdge[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const isStructural = (n: DiagramNode | undefined) => !!n && n.kind !== 'package' && !n.container;
  const folded = new Set<string>();
  for (const n of nodes) {
    if (n.definition || n.kind === 'package') continue;
    if (isStructural(byId.get(n.treeParent ?? ''))) folded.add(n.id);
  }
  // drop usages under folded usages too
  const isFolded = (n: DiagramNode): boolean => folded.has(n.id);

  const typingOf = new Map<string, string>();
  for (const e of edges) if (e.kind === 'typing') typingOf.set(e.source, e.target);

  const extraLines = new Map<string, Compartment[]>();
  const newEdges: DiagramEdge[] = [];
  for (const e of edges) {
    if ((e.kind === 'composition' || e.kind === 'reference') && folded.has(e.target)) {
      const usage = byId.get(e.target)!;
      const ownerId = e.source;
      if (folded.has(ownerId)) continue;
      const comps = extraLines.get(ownerId) ?? [];
      const title = usage.reference ? 'references' : (USAGE_TITLE[usage.kind] ?? 'features');
      let c = comps.find((x) => x.title === title);
      if (!c) comps.push((c = { title, lines: [] }));
      c.lines.push({
        text: `${usage.name ?? ''}${usage.type ? ' : ' + usage.type : ''}${usage.multiplicity ? ' ' + usage.multiplicity : ''}`,
        elementId: usage.elementId,
        source: usage.source,
      });
      extraLines.set(ownerId, comps);
      const def = typingOf.get(usage.id);
      if (def && byId.has(def) && !folded.has(def))
        newEdges.push({
          ...e,
          id: `compact:${e.id}`,
          target: def,
          label: `${usage.name ?? ''}${usage.multiplicity ? ' ' + usage.multiplicity : ''}`,
        });
      continue;
    }
    newEdges.push(e);
  }

  const outNodes: DiagramNode[] = [];
  for (const n of nodes) {
    if (isFolded(n)) continue;
    const extra = extraLines.get(n.id);
    outNodes.push(extra ? { ...n, compartments: [...(n.compartments ?? []), ...extra] } : n);
  }
  // edges touching folded usages (typing, redefinition, satisfy, ...) are lifted later by
  // filterDiagram via treeParent; typing edges of folded usages are redundant and dropped.
  const keepIds = new Set(outNodes.map((n) => n.id));
  const finalEdges = newEdges.filter((e) => !(e.kind === 'typing' && !keepIds.has(e.source)));
  // re-attach treeParent chain for lifting: folded nodes keep existing in the lookup via
  // a shadow entry hidden by kind, so give them to filterDiagram as invisible nodes
  const shadows = nodes.filter(isFolded).map((n) => ({ ...n, kind: '$folded', compartments: [] }));
  return { nodes: [...outNodes, ...shadows], edges: finalEdges };
}
